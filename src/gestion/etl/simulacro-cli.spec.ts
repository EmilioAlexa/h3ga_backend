import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  ejecutar,
  estaDentroDeUnRepositorio,
  leerArgumentos,
  UsoInvalidoError,
} from './simulacro.cli';

const URL = 'postgresql://u:p@localhost:5999/nada';
const base = ['--excel', 'a.xlsx', '--salida', '/x', '--equivalencias', '{}'];

describe('leerArgumentos', () => {
  it('toma la base y las equivalencias del entorno si no vienen como opción', () => {
    const a = leerArgumentos(['--excel', 'a.xlsx', '--salida', '/x'], {
      DATABASE_URL: URL,
      ETL_EQUIVALENCIAS: '{}',
    });
    expect(a).toMatchObject({
      excel: 'a.xlsx',
      databaseUrl: URL,
      equivalencias: '{}',
      ejecutor: 'comando',
    });
  });

  it('la opción gana al entorno', () => {
    const a = leerArgumentos([...base, '--database-url', URL], {
      DATABASE_URL: 'postgresql://otra/otra',
    });
    expect(a.databaseUrl).toBe(URL);
  });

  it.each([
    [['--excel', 'a.xlsx'], 'faltan datos'],
    [[...base, '--raro', 'x'], 'opción desconocida'],
    [[...base, '--ejecutor'], 'falta el valor'],
  ])('uso inválido %#: %s', (argv) => {
    expect(() => leerArgumentos(argv, { DATABASE_URL: URL })).toThrow(
      UsoInvalidoError,
    );
  });

  it('rechaza una base que no es postgresql://', () => {
    expect(() => leerArgumentos(base, { DATABASE_URL: 'mysql://x/y' })).toThrow(
      /postgresql/,
    );
  });

  it('no existe ninguna opción para escribir en la base', () => {
    expect(() =>
      leerArgumentos([...base, '--cargar', 'si'], { DATABASE_URL: URL }),
    ).toThrow(UsoInvalidoError);
  });
});

describe('estaDentroDeUnRepositorio', () => {
  it('el repositorio mismo y cualquier subcarpeta, existente o no, cuentan como dentro', () => {
    const raiz = resolve(__dirname, '../../..');
    expect(estaDentroDeUnRepositorio(raiz)).toBe(true);
    expect(estaDentroDeUnRepositorio(join(raiz, 'src'))).toBe(true);
    expect(estaDentroDeUnRepositorio(join(raiz, 'no', 'existe', 'aun'))).toBe(
      true,
    );
    expect(estaDentroDeUnRepositorio(join(raiz, 'src', '..', 'reportes'))).toBe(
      true,
    );
  });

  it('una carpeta con .git en un ancestro cuenta como dentro; una temporal sin .git, fuera', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cli-'));
    try {
      expect(estaDentroDeUnRepositorio(join(dir, 'salida'))).toBe(false);
      const otro = mkdtempSync(join(tmpdir(), 'cli-repo-'));
      try {
        // Un worktree trae .git como archivo; basta con que exista.
        require('node:fs').writeFileSync(join(otro, '.git'), 'gitdir: x');
        expect(estaDentroDeUnRepositorio(join(otro, 'a', 'b'))).toBe(true);
      } finally {
        rmSync(otro, { recursive: true, force: true });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('ejecutar', () => {
  it('se niega a escribir dentro del repo y ni siquiera intenta conectarse a la base', async () => {
    const salida: string[] = [];
    const codigo = await ejecutar(
      [
        '--excel',
        'a.xlsx',
        '--salida',
        join(resolve(__dirname, '../../..'), 'reporte'),
        '--equivalencias',
        '{}',
        '--database-url',
        URL,
      ],
      {},
      (l) => salida.push(l),
    );
    expect(codigo).toBe(2);
    expect(salida.join('\n')).toMatch(/fuera del repo/);
  });

  it('con argumentos incompletos devuelve 2 y explica el uso', async () => {
    const salida: string[] = [];
    expect(await ejecutar([], {}, (l) => salida.push(l))).toBe(2);
    expect(salida.join('\n')).toMatch(/Uso:/);
  });

  it('si algo falla imprime un mensaje genérico, sin la URL ni detalles de la base', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cli-'));
    const salida: string[] = [];
    try {
      const codigo = await ejecutar(
        [
          '--excel',
          join(dir, 'no-existe.xlsx'),
          '--salida',
          join(dir, 'salida'),
          '--equivalencias',
          '{}',
          '--database-url',
          'postgresql://usuario:secreto@127.0.0.1:1/nada',
        ],
        {},
        (l) => salida.push(l),
      );
      expect(codigo).toBe(1);
      const texto = salida.join('\n');
      expect(texto).not.toContain('secreto');
      expect(texto).not.toContain('127.0.0.1');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
