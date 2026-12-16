import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ContadorFolio,
  exigirBaseDePruebas,
  instantaneaContadores,
  restaurarContadores,
  VARIABLE_BASE_DESECHABLE,
} from '../../test/guarda-base-pruebas';

// Las suites e2e que escriben catálogos, contratos o contadores de folios nunca deben correr contra una base persistente.
const raiz = join(__dirname, '..', '..', 'test');
const SUITES_QUE_ESCRIBEN = [
  'commercial-core',
  'payments',
  'client-integrity',
  'client-retirement',
  'servicios-complementarios-documentos',
  'semilla-finanzas',
];
const con = (url?: string, extra: Record<string, string> = {}) =>
  ({ ...(url ? { DATABASE_URL: url } : {}), ...extra }) as NodeJS.ProcessEnv;

describe('Guarda de bases de pruebas para las suites que escriben', () => {
  it('se niega a correr contra una base cuyo nombre no contiene "test" ni "e2e"', () => {
    for (const url of [
      'postgresql://u:p@localhost:5432/h3ga_finanzas?schema=public',
      'postgresql://u:p@db.ejemplo.com:25060/defaultdb',
      'postgresql://u:p@localhost/produccion',
      'esto no es una url',
    ]) {
      expect(() => exigirBaseDePruebas(con(url))).toThrow(/Prueba destructiva rechazada/);
    }
    expect(() => exigirBaseDePruebas(con())).toThrow(/Prueba destructiva rechazada/);
  });

  it('acepta bases "test" o "e2e" y la autorización explícita de una base desechable', () => {
    expect(() => exigirBaseDePruebas(con('postgresql://u@localhost:5433/h3ga_finanzas_test?schema=public'))).not.toThrow();
    expect(() => exigirBaseDePruebas(con('postgresql://u@localhost/h3ga_E2E'))).not.toThrow();
    expect(() => exigirBaseDePruebas(con('postgresql://u@localhost/h3ga_finanzas', { [VARIABLE_BASE_DESECHABLE]: '1' }))).not.toThrow();
  });

  it.each(SUITES_QUE_ESCRIBEN)('%s llama a la guarda antes de crear la aplicación o escribir', (suite) => {
    const fuente = readFileSync(join(raiz, `${suite}.e2e-spec.ts`), 'utf8');
    const guarda = fuente.indexOf('exigirBaseDePruebas();');
    expect(guarda).toBeGreaterThan(-1);
    expect(fuente).toMatch(/import \{[^}]*exigirBaseDePruebas[^}]*\} from '\.\/guarda-base-pruebas'/);
    expect(guarda).toBeLessThan(fuente.indexOf('Test.createTestingModule'));
  });

  it.each(SUITES_QUE_ESCRIBEN)('%s no borra contadores de folios por servicio ni por año', (suite) => {
    const fuente = readFileSync(join(raiz, `${suite}.e2e-spec.ts`), 'utf8');
    expect(fuente).not.toMatch(/folios_contrato_contadores\.deleteMany/);
    expect(fuente).not.toMatch(/DELETE\s+FROM\s+folios_contrato_contadores/i);
  });
});

describe('Instantánea y restauración de contadores de folios', () => {
  function falso(filas: ContadorFolio[]) {
    const llamadas: string[] = [];
    const prisma = {
      folios_contrato_contadores: {
        findMany: async () => filas.map((f) => ({ ...f })),
        delete: async ({ where }: any) => {
          llamadas.push(`delete ${where.servicio_id_anio.servicio_id}/${where.servicio_id_anio.anio}`);
        },
        update: async ({ where, data }: any) => {
          llamadas.push(`update ${where.servicio_id_anio.servicio_id}/${where.servicio_id_anio.anio}=${data.ultimo}`);
        },
      },
    };
    return { prisma, llamadas };
  }

  it('borra solo las filas nuevas y devuelve ultimo solo en las modificadas; no toca las demás', async () => {
    const antes: ContadorFolio[] = [
      { servicio_id: 1, anio: 2026, ultimo: 5n },
      { servicio_id: 1, anio: 2025, ultimo: 900n },
      { servicio_id: 2, anio: 2026, ultimo: 7n },
    ];
    const ahora: ContadorFolio[] = [
      { servicio_id: 1, anio: 2026, ultimo: 8n }, // modificada por la prueba
      { servicio_id: 1, anio: 2025, ultimo: 900n }, // intacta
      { servicio_id: 2, anio: 2026, ultimo: 7n }, // intacta
      { servicio_id: 1, anio: 2024, ultimo: 3n }, // creada por la prueba
    ];
    const { prisma, llamadas } = falso(ahora);
    await restaurarContadores(prisma, antes);
    expect(llamadas.sort()).toEqual(['delete 1/2024', 'update 1/2026=5']);
  });

  it('sin diferencias no escribe nada', async () => {
    const filas: ContadorFolio[] = [{ servicio_id: 1, anio: 2026, ultimo: 5n }];
    const { prisma, llamadas } = falso(filas);
    await restaurarContadores(prisma, await instantaneaContadores(prisma));
    expect(llamadas).toEqual([]);
  });
});
