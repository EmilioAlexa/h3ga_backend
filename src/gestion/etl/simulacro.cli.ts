import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { PrismaClient } from '../../generated/prisma/client';
import {
  ClientesLecturaPrisma,
  UsuariosLecturaPrisma,
} from './clientes-lectura';
import { cargarEquivalencias } from './equivalencias';
import { ArchivoInvalidoError } from './lector-excel';
import { MapaAsesores } from './mapa-asesores';
import { simularCarga } from './simulacro';
import { escribirSimulacro } from './simulacro-reporte';

// Comando de la corrida de prueba (simulacro). SOLO LEE: compara el Excel contra la base y escribe
// simulacro.csv y simulacro-resumen.txt en una carpeta FUERA de cualquier repositorio. No hay modo de
// escritura: la conexión se abre con default_transaction_read_only y cada consulta va en una transacción
// READ ONLY. En consola imprime solo conteos y rutas de salida; nunca CURP, NSS ni RFC.
//
//   pnpm build
//   DATABASE_URL=postgresql://... node dist/gestion/etl/simulacro.cli.js \
//     --excel <ruta.xlsx> --equivalencias <ruta.json> --salida <carpeta fuera del repo>
//
// La base también puede darse con --database-url, pero la variable de entorno evita dejar la contraseña en
// el historial y en la lista de procesos.

export interface Argumentos {
  excel: string;
  salida: string;
  equivalencias: string;
  databaseUrl: string;
  ejecutor: string;
}

export class UsoInvalidoError extends Error {}

const USO =
  'Uso: simulacro.cli.ts --excel <ruta.xlsx> --salida <carpeta fuera del repo> --equivalencias <ruta.json|json> ' +
  '[--database-url <url>] [--ejecutor <nombre>]. Sin --database-url se usa DATABASE_URL; sin --equivalencias, ETL_EQUIVALENCIAS.';

export function leerArgumentos(
  argv: string[],
  env: NodeJS.ProcessEnv,
): Argumentos {
  const valores = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const nombre = argv[i];
    const valor = argv[i + 1];
    if (!/^--(excel|salida|equivalencias|database-url|ejecutor)$/.test(nombre))
      throw new UsoInvalidoError(`Opción desconocida. ${USO}`);
    if (valor === undefined || valor.startsWith('--'))
      throw new UsoInvalidoError(`Falta el valor de ${nombre}. ${USO}`);
    valores.set(nombre.slice(2), valor);
  }
  const excel = valores.get('excel');
  const salida = valores.get('salida');
  const equivalencias = valores.get('equivalencias') ?? env.ETL_EQUIVALENCIAS;
  const databaseUrl = valores.get('database-url') ?? env.DATABASE_URL;
  if (!excel || !salida || !equivalencias || !databaseUrl)
    throw new UsoInvalidoError(
      `Faltan datos: excel, salida, equivalencias y base. ${USO}`,
    );
  if (!/^postgres(ql)?:\/\//.test(databaseUrl))
    throw new UsoInvalidoError('La base debe ser una URL postgresql://.');
  return {
    excel,
    salida,
    equivalencias,
    databaseUrl,
    ejecutor: valores.get('ejecutor') ?? 'comando',
  };
}

// Resuelve una ruta aunque no exista todavía: el ancestro existente más cercano pasa por realpath (así un
// enlace simbólico no esconde que la carpeta cae dentro del repo) y se le añade el resto.
function rutaReal(ruta: string): string {
  let actual = resolve(ruta);
  const resto: string[] = [];
  while (!existsSync(actual)) {
    resto.unshift(basename(actual));
    const padre = dirname(actual);
    if (padre === actual) break;
    actual = padre;
  }
  return join(realpathSync(actual), ...resto);
}

// Una ruta está dentro de un repositorio si ella o algún ancestro tiene .git (carpeta, o archivo en un
// worktree), o si cae dentro del repositorio de este mismo código.
export function estaDentroDeUnRepositorio(ruta: string): boolean {
  const real = rutaReal(ruta);
  const raizDeEsteRepo = realpathSync(resolve(__dirname, '../../..'));
  if (real === raizDeEsteRepo || real.startsWith(raizDeEsteRepo + sep))
    return true;
  let actual = real;
  for (;;) {
    if (existsSync(join(actual, '.git'))) return true;
    const padre = dirname(actual);
    if (padre === actual) return false;
    actual = padre;
  }
}

export async function ejecutar(
  argv: string[],
  env: NodeJS.ProcessEnv,
  imprimir: (linea: string) => void,
): Promise<number> {
  let args: Argumentos;
  try {
    args = leerArgumentos(argv, env);
  } catch (e) {
    imprimir(
      e instanceof UsoInvalidoError ? e.message : 'Argumentos inválidos.',
    );
    return 2;
  }
  // Antes de tocar el Excel o la base.
  if (estaDentroDeUnRepositorio(args.salida)) {
    imprimir(
      'Me niego a escribir la salida dentro de un repositorio: el reporte, aunque va enmascarado, no debe terminar versionado. Usa una carpeta fuera del repo.',
    );
    return 2;
  }

  const pool = new Pool({
    connectionString: args.databaseUrl,
    options: '-c timezone=UTC -c default_transaction_read_only=on',
  });
  const db = new PrismaClient({ adapter: new PrismaPg(pool) });
  try {
    const equivalencias = await cargarEquivalencias(args.equivalencias);
    const asesores = new MapaAsesores(
      equivalencias,
      new UsuariosLecturaPrisma(db),
    );
    const hoy = new Date();
    const resultado = await simularCarga(readFileSync(args.excel), {
      archivo: basename(args.excel),
      ejecutor: args.ejecutor,
      hoy: new Date(
        Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), hoy.getUTCDate()),
      ),
      asesores,
      lectura: new ClientesLecturaPrisma(db),
    });
    const { csv, resumen } = await escribirSimulacro(args.salida, resultado);
    const t = resultado.totales;
    imprimir(
      'Corrida de prueba terminada (solo lectura, nada se escribió en la base).',
    );
    imprimir(`Leídos: ${t.leidos}`);
    imprimir(`Nuevos: ${t.nuevos}`);
    imprimir(`Duplicados: ${t.duplicados}`);
    imprimir(`Inconsistentes: ${t.inconsistentes}`);
    imprimir(`Rechazados: ${t.rechazados}`);
    imprimir(`Conciliación: ${t.conciliado ? 'OK' : 'ERROR'}`);
    imprimir(`Reporte: ${csv}`);
    imprimir(`Resumen: ${resumen}`);
    return t.conciliado ? 0 : 1;
  } catch (e) {
    // Mensajes propios (archivo inválido, equivalencias) son seguros; cualquier otro puede traer datos.
    imprimir(
      e instanceof ArchivoInvalidoError
        ? e.message
        : e instanceof Error && e.message.startsWith('Las equivalencias')
          ? e.message
          : 'La corrida de prueba falló. No se escribió nada en la base.',
    );
    return 1;
  } finally {
    await db.$disconnect();
    await pool.end().catch(() => undefined);
  }
}

if (require.main === module) {
  void ejecutar(process.argv.slice(2), process.env, (l) => console.log(l)).then(
    (codigo) => process.exit(codigo),
  );
}
