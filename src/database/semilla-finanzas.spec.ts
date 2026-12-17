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

  describe('conflicto visible y comprobación final', () => {
    const iniciales = sql.indexOf('-- Comprobación final');
    const comprobacion = sql.slice(iniciales);
    const previo = sql.slice(0, sql.indexOf('-- Si una base trae filas con IDs explícitos'));

    it('no abre transacción propia: así Prisma muestra el mensaje real del error', () => {
      expect(sql).not.toMatch(/^(BEGIN|COMMIT);$/m);
    });

    it('falla antes de insertar si un servicio de la semilla tiene otro codigo_folio o un código lo usa otro servicio', () => {
      expect(iniciales).toBeGreaterThan(0);
      expect(previo.indexOf('INSERT INTO')).toBe(-1);
      expect(previo.match(/RAISE EXCEPTION/g)).toHaveLength(2);
      expect(previo).toMatch(/s\."nombre" = esperado\.nombre AND s\."codigo_folio" IS DISTINCT FROM esperado\.codigo_folio;/);
      expect(previo).toMatch(/s\."codigo_folio" = esperado\.codigo_folio AND s\."nombre" <> esperado\.nombre;/);
      expect(previo).toContain('ya existe con codigo_folio');
      expect(previo).toContain('ya está asignado al servicio');
      expect(previo).toContain('no la modifica ni la omite');
    });

    it('comprueba al final las filas de la semilla y los catálogos de migraciones anteriores', () => {
      const pares = [...comprobacion.matchAll(/\('([a-z_]+)', '([^']+)'\)/g)].map(([, t, n]) => `${t}:${n}`);
      const esperadas = [
        ...['APD', 'Modalidad 10', 'Modalidad 40', 'M40 Retroactiva'].map((n) => `servicios:${n}`),
        ...['Activo', 'Finalizado', 'Cancelado'].map((n) => `estados_contratos:${n}`),
        ...['Transferencia bancaria', 'Efectivo', 'Depósito bancario'].map((n) => `formas_pago:${n}`),
        ...['Abono', 'Mensualidad', 'Pago único', 'Penalización'].map((n) => `tipos_cobro:${n}`),
        ...['Cambaceo', 'Marketing'].map((n) => `tipos_venta:${n}`),
        ...['En preparación', 'Generada', 'Cancelada'].map((n) => `estados_prenomina:${n}`),
        ...['administrador', 'administrador financiero', 'asesor', 'auxiliar administrativo'].map((n) => `roles:${n}`),
        ...['Pendiente de revisión financiera', 'Rechazado', 'Pendiente de autorización', 'Validado', 'Cancelado'].map((n) => `estados_pago:${n}`),
        ...['Comprobante de efectivo', 'Comprobante bancario', 'Comprobante de cheque'].map((n) => `tipos_evidencia_pago:${n}`),
        ...['Pendiente', 'Cubierto', 'Vencido', 'Cancelado'].map((n) => `estados_pago_programado:${n}`),
        ...['Asesor', 'Director', 'Gerente', 'IMSS', 'Referidor', 'Bróker', 'Empresa', 'Otro'].map((n) => `conceptos_dispersion:${n}`),
        ...['Pendiente de dispersión', 'Dispersada'].map((n) => `estados_comisiones:${n}`),
        ...['En preparación', 'Abierto', 'Cerrado', 'Cancelado'].map((n) => `estados_corte:${n}`),
      ];
      expect([...pares].sort()).toEqual([...esperadas].sort());
      expect(esperadas).toHaveLength(4 + 15 + 4 + 5 + 3 + 4 + 8 + 2 + 4);
    });

    it('exige exactamente un remanente activo (Empresa) y falla con un mensaje en español', () => {
      expect(comprobacion).toContain('"es_remanente" AND c."activo"');
      expect(comprobacion).toContain("ARRAY['Empresa']::text[]");
      expect(comprobacion).toContain('debe haber exactamente un remanente activo (Empresa)');
      expect(comprobacion).toContain('la comprobación final falló');
      expect(comprobacion.match(/RAISE EXCEPTION/g)).toHaveLength(1);
    });

    it('no trata una fila inactiva ni otro orden como incompatibles', () => {
      expect(comprobacion).not.toMatch(/"activo"\s*=|"orden"\s*=/);
    });
  });
});
