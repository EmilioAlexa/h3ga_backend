import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// La migración siembra los seis catálogos de Finanzas que quedan vacíos tras migrar una base limpia.
// Esta prueba lee el SQL (sin base de datos) y fija las 19 filas exactas y sus garantías de idempotencia.
const sql = readFileSync(
  join(
    __dirname,
    '..',
    '..',
    'prisma',
    'migrations',
    '20261216120000_semilla_catalogos_finanzas',
    'migration.sql',
  ),
  'utf8',
);

type Fila = (string | number)[];

function bloquesInsert(): Record<string, { columnas: string[]; filas: Fila[] }> {
  const resultado: Record<string, { columnas: string[]; filas: Fila[] }> = {};
  const patron =
    /INSERT INTO "(\w+)" \(([^)]*)\)\s*SELECT[\s\S]*?FROM \(VALUES([\s\S]*?)\) AS v\(/g;
  for (const [, tabla, columnas, valores] of sql.matchAll(patron)) {
    const filas = [...valores.matchAll(/\(([^()]*)\)/g)].map(([, interior]) =>
      [...interior.matchAll(/'((?:[^']|'')*)'|(\d+)(?:::smallint)?/g)].map(
        (m) => (m[1] !== undefined ? m[1].replace(/''/g, "'") : Number(m[2])),
      ),
    );
    resultado[tabla] = {
      columnas: columnas.split(',').map((c) => c.trim().replace(/"/g, '')),
      filas,
    };
  }
  return resultado;
}

describe('Migración semilla_catalogos_finanzas', () => {
  const bloques = bloquesInsert();

  it('siembra exactamente seis tablas', () => {
    expect(Object.keys(bloques).sort()).toEqual(
      [
        'estados_contratos',
        'estados_prenomina',
        'formas_pago',
        'servicios',
        'tipos_cobro',
        'tipos_venta',
      ].sort(),
    );
  });

  it('servicios: nombre y codigo_folio, activos', () => {
    expect(bloques.servicios.columnas).toEqual(['nombre', 'codigo_folio', 'activo']);
    expect(bloques.servicios.filas).toEqual([
      ['APD', 'APD'],
      ['Modalidad 10', 'M10'],
      ['Modalidad 40', 'M40'],
      ['M40 Retroactiva', 'M40R'],
    ]);
  });

  it('estados_contratos: solo Activo, Finalizado y Cancelado con su orden', () => {
    expect(bloques.estados_contratos.columnas).toEqual(['nombre', 'orden']);
    expect(bloques.estados_contratos.filas).toEqual([
      ['Activo', 3],
      ['Finalizado', 4],
      ['Cancelado', 5],
    ]);
  });

  it('formas_pago: sin Cheque', () => {
    expect(bloques.formas_pago.filas).toEqual([
      ['Transferencia bancaria'],
      ['Efectivo'],
      ['Depósito bancario'],
    ]);
  });

  it('tipos_cobro', () => {
    expect(bloques.tipos_cobro.filas).toEqual([
      ['Abono'],
      ['Mensualidad'],
      ['Pago único'],
      ['Penalización'],
    ]);
  });

  it('tipos_venta', () => {
    expect(bloques.tipos_venta.filas).toEqual([['Cambaceo'], ['Marketing']]);
  });

  it('estados_prenomina', () => {
    expect(bloques.estados_prenomina.filas).toEqual([
      ['En preparación'],
      ['Generada'],
      ['Cancelada'],
    ]);
  });

  it('suma 19 filas', () => {
    const total = Object.values(bloques).reduce((n, b) => n + b.filas.length, 0);
    expect(total).toBe(19);
  });

  it('no usa IDs explícitos y los activos nacen en true', () => {
    for (const { columnas } of Object.values(bloques)) {
      expect(columnas).not.toContain('id');
    }
    expect(sql.match(/SELECT v\.nombre, v\.codigo_folio, true/g)).toHaveLength(1);
    expect(sql.match(/SELECT v\.nombre, true/g)).toHaveLength(3);
  });

  it('es idempotente y no modifica filas existentes', () => {
    const inserciones = sql.match(/^INSERT INTO /gm) ?? [];
    expect(inserciones).toHaveLength(6);
    expect(sql.match(/WHERE NOT EXISTS/g)).toHaveLength(6);
    expect(sql.match(/ON CONFLICT DO NOTHING/g)).toHaveLength(6);
    expect(sql).toMatch(/"codigo_folio" = v\.codigo_folio/);
    expect(sql).not.toMatch(/\b(UPDATE|DELETE|TRUNCATE|DROP|ALTER)\b/i);
  });

  it('no siembra datos operativos ni credenciales', () => {
    expect(sql).not.toMatch(
      /INSERT INTO "(usuarios|clientes|contratos|folios_contrato_contadores|roles)"/,
    );
    expect(sql).not.toMatch(/password|Borrador|Pendiente de aprobaci/i);
  });
});
