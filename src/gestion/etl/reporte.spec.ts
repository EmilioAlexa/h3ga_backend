import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  codigoDe,
  enmascarar,
  escribirReporte,
  esRutinario,
  subcarpetaDeCorrida,
} from './reporte';
import { ReporteEtl } from './tipos';

// Datos ficticios: CURP y NSS inventados (no pertenecen a nadie).
const CURP = 'HEGM900101HQRRRR09';
const NSS = '12345678901';

function reporte(renglones: ReporteEtl['renglones']): ReporteEtl {
  return {
    cabecera: {
      archivo: 'ficticio.xlsx',
      huellaSha256: 'a'.repeat(64),
      modo: 'comando',
      ejecutor: 'admin@ejemplo.test',
      simulacro: true,
      inicio: '2026-12-07T00:00:00.000Z',
      fin: '2026-12-07T00:00:01.000Z',
    },
    totales: {
      leidos: renglones.length,
      cargados: 0,
      rechazados: renglones.length,
      duplicadosEnArchivo: 0,
      yaExistian: 0,
      conAdvertencias: 0,
      conAjustes: 0,
      lotes: 0,
      lotesDegradados: 0,
      pendientesDeCaptura: 0,
      objetivoAsumido: 0,
      renglonesVaciosIgnorados: 0,
    },
    conciliacion: { ok: true, detalle: '' },
    resumenPorCodigo: {},
    estatusVaciosPorEtapa: {},
    renglones,
    nombresDivididos: [],
    columnasNoMigradas: [],
  };
}

describe('enmascarar', () => {
  it('deja solo los últimos 4 caracteres y conserva la longitud', () => {
    const m = enmascarar(CURP);
    expect(m).toHaveLength(CURP.length);
    expect(m.endsWith(CURP.slice(-4))).toBe(true);
    expect(m.slice(0, -4)).toBe('•'.repeat(CURP.length - 4));
    expect(m).not.toContain(CURP.slice(0, 14));
    expect(enmascarar(NSS)).toBe('•'.repeat(7) + '8901');
  });

  it('oculta por completo un valor de 4 caracteres o menos y acepta el vacío', () => {
    expect(enmascarar('1234')).toBe('••••');
    expect(enmascarar('12')).toBe('••');
    expect(enmascarar('')).toBe('');
  });

  it('un valor de 5 caracteres deja visible solo el último cuatro', () => {
    expect(enmascarar('12345')).toBe('•2345');
  });
});

describe('esRutinario y codigoDe', () => {
  it.each([
    'nombre_dividido',
    'Etapa 3: avance_por_iniciar_a_10: el avance 0 se guarda como 10',
    'campos_pendientes_de_captura: domicilio, estado',
    'objetivo_asumido',
    'Ley probable: catalogo_normalizado',
  ])('%p es rutinario', (m) => {
    expect(esRutinario(m)).toBe(true);
  });

  it.each([
    'Etapa 1: avance_fuera_de_rango: el avance viene fuera de rango',
    'telefono_invalido: se carga vacío',
    'posible_duplicado: misma persona que la fila 7',
    'Ley probable: otra_cosa',
    '',
  ])('%p no es rutinario', (m) => {
    expect(esRutinario(m)).toBe(false);
  });

  it('codigoDe extrae el primer código snake_case o devuelve null', () => {
    expect(codigoDe('Etapa 1: avance_fuera_de_rango: texto')).toBe(
      'avance_fuera_de_rango',
    );
    expect(codigoDe('nombre_dividido')).toBe('nombre_dividido');
    expect(codigoDe('sin codigo aqui')).toBeNull();
    expect(codigoDe('')).toBeNull();
  });
});

describe('escribirReporte', () => {
  let carpeta: string;
  beforeEach(() => {
    carpeta = mkdtempSync(join(tmpdir(), 'etl-reporte-'));
  });
  afterEach(() => rmSync(carpeta, { recursive: true, force: true }));

  const renglones: ReporteEtl['renglones'] = [
    {
      fila: 6,
      idExcel: 1,
      clase: 'cargado',
      curp: enmascarar(CURP),
      nss: enmascarar(NSS),
      ajustes: [],
      advertencias: [],
      rechazos: [],
    },
    {
      fila: 7,
      idExcel: null,
      clase: 'rechazado',
      curp: enmascarar(CURP),
      nss: null,
      ajustes: [],
      advertencias: [],
      rechazos: ['El correo, "raro"\nsegunda línea', 'otro motivo'],
    },
  ];

  it('crea la carpeta (aunque no exista) y escribe reporte.json y rechazados.csv', async () => {
    const destino = join(carpeta, 'a', 'b');
    const { json, csv } = await escribirReporte(destino, reporte(renglones));
    expect(json).toBe(join(destino, 'reporte.json'));
    expect(csv).toBe(join(destino, 'rechazados.csv'));
    expect(JSON.parse(readFileSync(json, 'utf8')).totales.leidos).toBe(2);
  });

  it('el CSV lleva BOM, solo los rechazados, comillas escapadas y motivos unidos por " | "', async () => {
    const { csv } = await escribirReporte(carpeta, reporte(renglones));
    const texto = readFileSync(csv, 'utf8');
    expect(texto.charCodeAt(0)).toBe(0xfeff);
    const cuerpo = texto.slice(1);
    expect(cuerpo.startsWith('fila,id_excel,curp,nss,motivos\n')).toBe(true);
    expect(cuerpo).toContain('7,,');
    expect(cuerpo).not.toContain('6,1,');
    expect(cuerpo).toContain(
      '"El correo, ""raro""\nsegunda línea | otro motivo"',
    );
    expect(cuerpo.endsWith('\n')).toBe(true);
  });

  it('un motivo con solo salto de línea o solo retorno de carro se entrecomilla', async () => {
    const r = (rechazo: string) => ({ ...renglones[1], rechazos: [rechazo] });
    const { csv } = await escribirReporte(
      carpeta,
      reporte([r('uno\ndos'), r('tres\rcuatro')]),
    );
    const cuerpo = readFileSync(csv, 'utf8').slice(1);
    expect(cuerpo).toContain('"uno\ndos"');
    expect(cuerpo).toContain('"tres\rcuatro"');
  });

  it('ni el JSON ni el CSV contienen la CURP ni el NSS completos', async () => {
    const { json, csv } = await escribirReporte(carpeta, reporte(renglones));
    for (const ruta of [json, csv]) {
      const t = readFileSync(ruta, 'utf8').toUpperCase();
      expect(t).not.toContain(CURP);
      expect(t).not.toContain(NSS);
      expect(t).toContain(CURP.slice(-4));
    }
  });

  it('sin rechazados el CSV trae solo la cabecera', async () => {
    const { csv } = await escribirReporte(carpeta, reporte([renglones[0]]));
    expect(readFileSync(csv, 'utf8').slice(1)).toBe(
      'fila,id_excel,curp,nss,motivos\n',
    );
  });
});

describe('subcarpetaDeCorrida', () => {
  it('arma fecha, hora, huella e identificador, sin nada del archivo subido', () => {
    const huella = 'abcdef0123456789'.repeat(4);
    const nombre = subcarpetaDeCorrida(huella);
    expect(nombre).toMatch(/^\d{8}-\d{6}-abcdef01-[0-9a-f]{4}$/);
    expect(nombre).not.toMatch(/[\/.]/);
  });

  it('dos corridas con la misma huella no tienen por qué coincidir (sufijo aleatorio)', () => {
    const nombres = new Set(
      Array.from({ length: 20 }, () => subcarpetaDeCorrida('f'.repeat(64))),
    );
    expect(nombres.size).toBeGreaterThan(1);
  });
});
