import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as ExcelJS from 'exceljs';
import { COLUMNAS_OBLIGATORIAS } from '../src/gestion/etl/lector-excel';

// Piezas ficticias compartidas por la prueba unitaria del simulacro y su prueba contra PostgreSQL: renglones
// del Excel con CURP, RFC, NSS y nombres inventados, y el armado de un libro con la forma del formato.
export const DIR = resolve(__dirname, 'fixtures/etl');
export const FIXTURE = resolve(DIR, 'FORMATO_CONTROL_OPERATIVO_FICTICIO.xlsx');
export const EQUIVALENCIAS = JSON.parse(
  readFileSync(resolve(DIR, 'equivalencias-asesores.json'), 'utf8'),
) as Record<string, string>;

export const utc = (a: number, m: number, d: number) =>
  new Date(Date.UTC(a, m - 1, d));
export const HOY = utc(2026, 11, 16);
const CONSONANTES = 'BCDFGHJKLMNPQRSTVWXYZ';
const NOMBRES = [
  'Ana',
  'Luis',
  'Marta',
  'Pedro',
  'Sofia',
  'Raul',
  'Elena',
  'Hugo',
];
const APELLIDOS = [
  'Gomez',
  'Ruiz',
  'Torres',
  'Vega',
  'Rios',
  'Mena',
  'Soto',
  'Cruz',
];

// Identificadores ficticios únicos por n.
export const curpDe = (n: number) =>
  `PEXA700909HQR${CONSONANTES[n % 21]}${CONSONANTES[Math.floor(n / 21) % 21]}B0${n % 10}`;
export const rfcDe = (n: number) =>
  `${CONSONANTES[n % 21]}${CONSONANTES[Math.floor(n / 21) % 21]}XA700909AB${n % 10}`;
export const nssDe = (n: number) => `9900000${String(n).padStart(4, '0')}`;

const estatusDe = (n: number) =>
  COLUMNAS_OBLIGATORIAS.find((c) => c.startsWith(`${n}. `))!;

export function celdas(
  n: number,
  cambios: Record<string, unknown> = {},
): Record<string, unknown> {
  const c: Record<string, unknown> = {
    ID: n,
    'Nombre del cliente': `${NOMBRES[n % 8]} ${APELLIDOS[Math.floor(n / 8) % 8]} ${APELLIDOS[(n + 3) % 8]}`,
    Referidor: 'Instagram',
    Teléfono: `98766${String(10000 + n)}`,
    Asesor: 'Lic. Marco Hernández',
    'Fecha ingreso': utc(2025, 1, 17),
    CURP: curpDe(n),
    'Fecha de nacimiento': utc(1970, 9, 9),
    Edad: 56,
    'Estado civil': 'Casado (a)',
    'Dependientes económicos': 2,
    RFC: rfcDe(n),
    Email: `cliente${n}@ejemplo.test`,
    'Régimen seguridad social': 'IMSS',
    NSS: nssDe(n),
    'Ley probable': 'Ley 73',
    'Semanas IMSS reconocidas': 1094,
    'Semanas a recuperar': 200,
    '¿Tiene ISSSTE?': 'No',
    AFORE: 'Sura',
    'Días desde alta': 668,
    'Fecha compromiso total': 46000,
    'Observaciones generales': null,
    'Requiere contadora': 'No',
  };
  for (let e = 0; e < 16; e++) {
    const s = e === 0 ? '' : String(e);
    c[estatusDe(e)] =
      e === 0
        ? 'Finalizado'
        : e === 1
          ? 'En proceso asesor'
          : e === 15
            ? 'Por iniciar'
            : 'No aplica';
    c[`Fecha compromiso${s}`] =
      e === 0 ? utc(2025, 2, 1) : e === 1 ? utc(2025, 4, 2) : null;
    c[`Avance${e}`] = e === 0 ? 1 : e === 1 ? 0.4 : e === 15 ? 0.1 : 0;
    if (e > 0)
      c[`Acción a realizar${e}`] =
        e === 1 ? 'Elaborar diagnóstico especializado' : null;
  }
  return { ...c, ...cambios };
}

let ENCABEZADOS: string[] = [];
export async function cargarEncabezados(): Promise<void> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(FIXTURE);
  const fila = wb.getWorksheet('Clientes')!.getRow(5);
  ENCABEZADOS = [];
  for (let c = 1; c <= 93; c++) ENCABEZADOS.push(String(fila.getCell(c).value));
}

// Libro con la forma del formato: encabezados en la fila 5 y datos desde la 6. Las claves de cada renglón
// se buscan por encabezado sin espacios finales.
export async function libro(
  renglones: Record<string, unknown>[],
  vacios = 0,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const hoja = wb.addWorksheet('Clientes');
  ENCABEZADOS.forEach((e, i) => (hoja.getRow(5).getCell(i + 1).value = e));
  let fila = 6;
  for (const r of renglones) {
    ENCABEZADOS.forEach((e, i) => {
      const v = r[e.trim()];
      if (v !== undefined) hoja.getRow(fila).getCell(i + 1).value = v as never;
    });
    fila++;
  }
  // Restos de fórmulas: sin nombre, CURP ni NSS, pero con un valor calculado.
  for (let k = 0; k < vacios; k++, fila++) {
    hoja
      .getRow(fila)
      .getCell(ENCABEZADOS.findIndex((e) => e.trim() === 'Edad') + 1).value =
      55;
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
