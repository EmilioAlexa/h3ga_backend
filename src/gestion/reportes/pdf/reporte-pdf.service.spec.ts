import { textosPorPagina } from '../../../../test/texto-de-pdf';
import { ReporteOperativo } from '../reporte-operativo';
import { ReportePdfService } from './reporte-pdf.service';

// El PDF del reporte operativo se genera a partir del reporte ya calculado (no toca la base): se prueba con
// reportes de ejemplo y se lee el texto de vuelta con pdf-parse.
// Leer el texto del PDF lanza un proceso de Node: con toda la suite en paralelo puede tardar más de 5 s.
jest.setTimeout(60_000);

const ESTATUS = [
  'No aplica',
  'Por iniciar',
  'En proceso cliente',
  'En proceso asesor',
  'En proceso Instituto',
  'Finalizado',
  'Bloqueado',
  'Cancelado',
  'Detenido',
];
const NOMBRES = [
  'Diagnóstico inicial',
  'Diagnóstico especializado',
  'Corrección de datos personales',
  'Unificación de NSS',
  'Aclaración/recuperación de semanas',
];

function cartera(
  conteos: Record<number, Record<string, number>> = {},
): ReporteOperativo['cartera'] {
  return {
    estatus: ESTATUS,
    etapas: NOMBRES.map((nombre, paso) => {
      const por_estatus = Object.fromEntries(ESTATUS.map((e) => [e, conteos[paso]?.[e] ?? 0]));
      return {
        numero_paso: paso,
        nombre,
        total: Object.values(por_estatus).reduce((a, b) => a + b, 0),
        por_estatus,
      };
    }),
  };
}

const reporteConDatos = (): ReporteOperativo => ({
  periodo: 'semanal',
  desde: '2026-11-09',
  hasta: '2026-11-15',
  hoy: '2026-11-11',
  alcance: 'asesor',
  cartera: cartera({ 0: { 'Por iniciar': 3, Finalizado: 2 }, 2: { Bloqueado: 1 } }),
  finalizados: {
    total: 7,
    lista: [
      {
        cliente: 'Cliente Alfa Ficticio',
        numero_paso: 0,
        etapa: 'Diagnóstico inicial',
        fecha_completada: '2026-11-12',
      },
    ],
  },
  vencimientos: {
    vencidos: 4,
    por_vencer: 5,
    lista: [
      {
        cliente: 'Cliente Beta Ficticio',
        numero_paso: 2,
        etapa: 'Corrección de datos personales',
        fecha_compromiso: '2026-11-10',
        situacion: 'vencido',
      },
      {
        cliente: 'Cliente Gamma Ficticio',
        numero_paso: 3,
        etapa: 'Unificación de NSS',
        fecha_compromiso: '2026-11-13',
        situacion: 'por_vencer',
      },
    ],
  },
  rechazo: {
    tasa: 0.25,
    bloqueos: 2,
    etapas_con_cambios: 8,
    motivos: [
      { motivo: 'Error en el acta de nacimiento', total: 2 },
      { motivo: 'Falta comprobante', total: 1 },
    ],
  },
  clientes_nuevos: {
    total: 6,
    por_regimen: [
      { regimen: 'IMSS', total: 4 },
      { regimen: 'ISSSTE', total: 2 },
    ],
  },
  trazabilidad: {
    total: 2,
    lista: [
      {
        cliente: 'Cliente Alfa Ficticio',
        numero_paso: 2,
        etapa: 'Corrección de datos personales',
        estatus_anterior: null,
        estatus_nuevo: 'Por iniciar',
        fecha: '2026-11-10',
        asesor: 'Elena Rivas',
      },
      {
        cliente: 'Cliente Delta Ficticio',
        numero_paso: 4,
        etapa: 'Aclaración/recuperación de semanas',
        estatus_anterior: 'Por iniciar',
        estatus_nuevo: 'Bloqueado',
        fecha: '2026-11-11',
        asesor: 'Sin asesor',
      },
    ],
  },
});

const reporteVacio = (): ReporteOperativo => ({
  periodo: 'mensual',
  desde: '2026-02-01',
  hasta: '2026-02-28',
  hoy: '2026-11-11',
  alcance: 'asesor',
  cartera: cartera(),
  finalizados: { total: 0, lista: [] },
  vencimientos: { vencidos: 0, por_vencer: 0, lista: [] },
  rechazo: { tasa: 0, bloqueos: 0, etapas_con_cambios: 0, motivos: [] },
  clientes_nuevos: { total: 0, por_regimen: [] },
  trazabilidad: { total: 0, lista: [] },
});

const normalizado = (paginas: string[]) => paginas.join('\n').replace(/\s+/g, ' ');

describe('ReportePdfService', () => {
  const servicio = new ReportePdfService();

  it('CP-65 el texto del PDF contiene el periodo, los totales y la tasa de rechazo del reporte', async () => {
    const pdf = await servicio.generar(reporteConDatos());
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const paginas = await textosPorPagina(pdf);
    const texto = normalizado(paginas);

    // Encabezado corporativo del formato y título del reporte.
    for (const pagina of paginas) {
      expect(pagina).toContain('CONSULTORÍA EN PENSIONES');
      expect(pagina).toContain('UNIDAD PREMIUM');
    }
    expect(texto).toContain('REPORTE OPERATIVO');
    // Periodo, referencia y alcance.
    expect(texto).toMatch(/semanal/i);
    expect(texto).toContain('09/11/2026');
    expect(texto).toContain('15/11/2026');
    expect(texto).toContain('11/11/2026');
    // Totales del resumen.
    expect(texto).toMatch(/Trámites finalizados\s+7/);
    expect(texto).toMatch(/Vencidos\s+4/);
    expect(texto).toMatch(/Por vencer\s+5/);
    expect(texto).toMatch(/Clientes nuevos\s+6/);
    // Tasa de rechazo (25 %), sus componentes y motivos.
    expect(texto).toContain('Tasa de rechazo');
    expect(texto).toContain('25.0 %');
    expect(texto).toContain('Error en el acta de nacimiento');
    // Secciones con sus datos.
    expect(texto).toContain('Cartera por etapa y estatus');
    expect(texto).toContain('Diagnóstico especializado');
    expect(texto).toContain('Cliente Alfa Ficticio');
    expect(texto).toContain('Cliente Beta Ficticio');
    expect(texto).toContain('Vencido');
    expect(texto).toContain('Por vencer');
    expect(texto).toContain('ISSSTE');
    // Sin el desglose por asesor: solo lo ve el supervisor.
    expect(texto).not.toContain('Avance promedio por asesor');
  });

  it('el supervisor recibe además el avance promedio por asesor', async () => {
    const reporte = reporteConDatos();
    reporte.alcance = 'supervisor';
    reporte.por_asesor = [
      { asesor_id: 'a1', asesor: 'Ana Ficticia', clientes: 12, avance_promedio: 37.5 },
      { asesor_id: 'a2', asesor: 'Luis Ficticio', clientes: 8, avance_promedio: 52 },
    ];
    const texto = normalizado(await textosPorPagina(await servicio.generar(reporte)));
    expect(texto).toContain('Avance promedio por asesor');
    expect(texto).toContain('Ana Ficticia');
    expect(texto).toContain('37.5 %');
    expect(texto).toContain('Luis Ficticio');
    expect(texto).toContain('52.0 %');
  });

  it('CP-66 un periodo sin datos genera el PDF sin error, con ceros', async () => {
    const pdf = await servicio.generar(reporteVacio());
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const texto = normalizado(await textosPorPagina(pdf));
    expect(texto).toMatch(/mensual/i);
    expect(texto).toContain('01/02/2026');
    expect(texto).toContain('28/02/2026');
    expect(texto).toMatch(/Trámites finalizados\s+0/);
    expect(texto).toMatch(/Vencidos\s+0/);
    expect(texto).toContain('0.0 %');
    expect(texto).toContain('Sin registros'); // las listas vacías lo dicen en lugar de dejar la tabla en blanco
    expect(texto).not.toMatch(/undefined|null|NaN/);
  });

  it('las listas largas y los motivos largos no rompen el diseño: el reporte crece a más páginas', async () => {
    const reporte = reporteConDatos();
    reporte.vencimientos.lista = Array.from({ length: 10 }, (_, i) => ({
      cliente: `Cliente Número ${i + 1} con un nombre bastante largo para forzar el ajuste de línea en la celda`,
      numero_paso: 2,
      etapa: 'Corrección de datos personales',
      fecha_compromiso: '2026-11-10',
      situacion: 'vencido' as const,
    }));
    reporte.rechazo.motivos = Array.from({ length: 5 }, (_, i) => ({
      motivo: `Motivo ${i + 1}: ${'texto muy largo '.repeat(12)}`,
      total: 5 - i,
    }));
    const paginas = await textosPorPagina(await servicio.generar(reporte));
    const texto = normalizado(paginas);
    expect(texto).toContain('Cliente Número 10');
    expect(texto).toContain('Motivo 5');
    for (const pagina of paginas) expect(pagina).toContain('CONSULTORÍA EN PENSIONES');
  });

  it('imprime la matriz de cartera con sus nueve estatus y el conteo de cada etapa', async () => {
    const reporte = reporteConDatos();
    reporte.cartera = cartera({ 0: { 'Por iniciar': 3, Finalizado: 2, Detenido: 4 }, 2: { Bloqueado: 1, Cancelado: 6 } });
    const texto = normalizado(await textosPorPagina(await servicio.generar(reporte)));
    for (const e of ['No aplica', 'Por iniciar', 'En proc. cliente', 'En proc. asesor', 'En proc. Instituto', 'Finalizado', 'Bloqueado', 'Cancelado', 'Detenido']) {
      expect(texto).toContain(e);
    }
    // Una fila por etapa 0 a 4: nombre y, en el orden de los estatus, un conteo por columna y el total al final.
    expect(texto).toContain('0. Diagnóstico inicial 0 3 0 0 0 2 0 0 4 9');
    expect(texto).toContain('1. Diagnóstico especializado 0 0 0 0 0 0 0 0 0 0');
    expect(texto).toContain('2. Corrección de datos personales 0 0 0 0 0 0 1 6 0 7');
    expect(texto).toContain('4. Aclaración/ recuperación de semanas 0 0 0 0 0 0 0 0 0 0'); // el nombre largo parte el renglón tras la diagonal
  });

  it('imprime rechazo, trazabilidad y por asesor tal cual los devuelve el servicio', async () => {
    const reporte = reporteConDatos();
    reporte.alcance = 'supervisor';
    reporte.trazabilidad.total = 35;
    reporte.por_asesor = [
      { asesor_id: 'a1', asesor: 'Ana Ficticia', clientes: 12, avance_promedio: 37.5 },
      { asesor_id: null, asesor: 'Sin asesor', clientes: 3, avance_promedio: 0 },
    ];
    const texto = normalizado(await textosPorPagina(await servicio.generar(reporte)));
    expect(texto).toContain('Supervisor: todos los clientes');
    expect(texto).toContain('Trazabilidad de etapas (35)');
    expect(texto).toContain('Se muestran los 2 cambios más recientes de 35.');
    expect(texto).toContain('Cliente Delta Ficticio');
    expect(texto).toContain('Por iniciar Bloqueado'); // estatus anterior y nuevo del cambio
    expect(texto).toContain('— Por iniciar'); // primer registro de la etapa: sin estatus anterior
    expect(texto).toContain('Elena Rivas');
    // La columna de fecha es lo bastante ancha para que ninguna fecha se parta en dos renglones.
    expect(texto).toContain('10/11/2026 Elena Rivas');
    expect(texto).toContain('11/11/2026 Sin asesor');
    expect(texto).toMatch(/Sin asesor\s+3\s+0\.0 %/);
    expect(texto).toContain('Se muestran los 1 más recientes de 7.');
    expect(texto).toContain('Se muestran las 2 más atrasadas o próximas.');
    expect(texto).not.toMatch(/undefined|null|NaN/);
  });

  it('un reporte pequeño cabe en una página y uno con listas completas pagina con el encabezado en cada hoja', async () => {
    const corto = await textosPorPagina(await servicio.generar(reporteVacio()));
    const reporte = reporteConDatos();
    reporte.alcance = 'supervisor';
    reporte.finalizados = {
      total: 10,
      lista: Array.from({ length: 10 }, (_, i) => ({ cliente: `Finalizado Número ${i + 1}`, numero_paso: 1, etapa: 'Diagnóstico especializado', fecha_completada: '2026-11-12' })),
    };
    reporte.trazabilidad = {
      total: 20,
      lista: Array.from({ length: 20 }, (_, i) => ({
        cliente: `Trazado Número ${i + 1}`, numero_paso: 3, etapa: 'Unificación de NSS', estatus_anterior: i === 0 ? null : 'Por iniciar', estatus_nuevo: 'En proceso asesor', fecha: '2026-11-10', asesor: 'Elena Rivas',
      })),
    };
    reporte.por_asesor = Array.from({ length: 15 }, (_, i) => ({ asesor_id: `a${i}`, asesor: `Asesor Número ${i + 1}`, clientes: i, avance_promedio: i }));
    const largo = await textosPorPagina(await servicio.generar(reporte));
    expect(largo.length).toBeGreaterThan(corto.length);
    expect(largo.length).toBeGreaterThanOrEqual(3);
    for (const pagina of largo) {
      expect(pagina).toContain('CONSULTORÍA EN PENSIONES');
      expect(pagina).toContain('REPORTE OPERATIVO');
    }
    const texto = normalizado(largo);
    for (const n of [1, 10]) expect(texto).toContain(`Finalizado Número ${n}`);
    for (const n of [1, 20]) expect(texto).toContain(`Trazado Número ${n}`);
    expect(texto).toContain('Asesor Número 15');
    // Las notas cierran el documento.
    expect(largo[largo.length - 1]).toContain('NOTAS:');
    // Un título de sección nunca queda como última línea de una página (sin su tabla).
    for (const pagina of largo.slice(0, -1)) expect(pagina.trimEnd()).not.toMatch(/\n\d\. [^\n]*$/);
  });

  it('el periodo, el resumen y la situación de cada vencimiento salen en el orden y con los valores del reporte', async () => {
    const texto = normalizado(await textosPorPagina(await servicio.generar(reporteConDatos())));
    expect(texto).toContain('Periodo 09/11/2026 al 15/11/2026');
    expect(texto).toContain('Etapas en cartera (etapas 0 a 4) 6');
    expect(texto).toContain('Cliente Beta Ficticio 2. Corrección de datos personales 10/11/2026 Vencido');
    expect(texto).toContain('Cliente Gamma Ficticio 3. Unificación de NSS 13/11/2026 Por vencer');
  });

  it('la nota de recorte solo aparece cuando la lista trae menos filas que el total', async () => {
    const completo = reporteConDatos();
    completo.finalizados.total = 1;
    completo.vencimientos = { ...completo.vencimientos, vencidos: 1, por_vencer: 1 };
    completo.trazabilidad.total = 2;
    const texto = normalizado(await textosPorPagina(await servicio.generar(completo)));
    expect(texto).not.toContain('Se muestran');
  });

  it('el título de una sección no queda solo al final de una página, con ninguna longitud de lista', async () => {
    for (let n = 0; n <= 10; n++) {
      const reporte = reporteConDatos();
      reporte.finalizados = {
        total: n,
        lista: Array.from({ length: n }, (_, i) => ({ cliente: `Finalizado ${i + 1}`, numero_paso: 1, etapa: 'Diagnóstico especializado', fecha_completada: '2026-11-12' })),
      };
      const paginas = await textosPorPagina(await servicio.generar(reporte));
      for (const pagina of paginas.slice(0, -1)) expect(pagina.trimEnd().split('\n').pop()).not.toMatch(/^\d\. /);
    }
  });
});
