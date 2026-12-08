import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { PrismaClient } from '../src/generated/prisma/client';
import { ClientesLecturaPrisma } from '../src/gestion/etl/clientes-lectura';
import { MapaAsesores } from '../src/gestion/etl/mapa-asesores';
import { ROL_ASESOR } from '../src/gestion/avisos/alcance-clientes';
import { ejecutar } from '../src/gestion/etl/simulacro.cli';
import { simularCarga } from '../src/gestion/etl/simulacro';
import {
  csvDeSimulacro,
  resumenDeSimulacro,
} from '../src/gestion/etl/simulacro-reporte';
import { validarRenglon } from '../src/gestion/etl/validador-renglon';
import {
  HOY,
  cargarEncabezados,
  celdas,
  curpDe,
  libro,
  nssDe,
  rfcDe,
} from './etl-simulacro-base';

// Garantía de cero escrituras del simulacro contra PostgreSQL real (base propia de esta prueba, definida con
// DATABASE_URL). El simulacro corre con un cliente Prisma cuyos eventos de consulta se registran: si pasa
// cualquier INSERT, UPDATE, DELETE u otra sentencia que no sea SELECT (salvo BEGIN, COMMIT y el SET
// TRANSACTION READ ONLY propio de la lectura), la prueba falla. Además se cuentan los renglones de TODAS las
// tablas antes y después. El sembrado inicial (que sí escribe) usa otro cliente y ocurre antes de la corrida.
const URL = process.env.DATABASE_URL;
const describeConBase = URL ? describe : describe.skip;

const adaptador = () =>
  new PrismaPg(
    new Pool({ connectionString: URL!, options: '-c timezone=UTC' }),
  );
const clienteComun = () => new PrismaClient({ adapter: adaptador() });
const clienteConRegistro = () =>
  new PrismaClient({
    adapter: adaptador(),
    log: [{ emit: 'event', level: 'query' }],
  });

async function conteoDeTodasLasTablas(
  db: PrismaClient,
): Promise<Record<string, number>> {
  const filas = await db.$queryRawUnsafe<{ tabla: string; n: number }[]>(
    `SELECT table_name AS tabla,
            (xpath('/row/c/text()', query_to_xml('SELECT count(*) AS c FROM public.' || quote_ident(table_name), false, true, '')))[1]::text::int AS n
       FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name`,
  );
  return Object.fromEntries(filas.map((f) => [f.tabla, Number(f.n)]));
}

describeConBase('simulacro contra PostgreSQL: cero escrituras', () => {
  const sembrador = URL ? clienteComun() : (null as never);
  const espia = URL ? clienteConRegistro() : (null as never);
  const sufijo = randomUUID().slice(0, 8);
  let asesorId = '';
  const creados = {
    usuario: '',
    clientes: [] as string[],
    catalogos: [] as {
      tabla: 'regimen_principal' | 'ley_probable' | 'afore';
      id: number;
    }[],
  };
  const sentencias: string[] = [];

  const catalogo = async (
    tabla: 'regimen_principal' | 'ley_probable' | 'afore',
    nombre: string,
  ) => {
    const modelo = sembrador[tabla] as unknown as {
      findFirst: (a: object) => Promise<{ id: number } | null>;
      create: (a: object) => Promise<{ id: number }>;
    };
    const previo = await modelo.findFirst({ where: { nombre } });
    if (previo) return previo.id;
    const nuevo = await modelo.create({ data: { nombre } });
    creados.catalogos.push({ tabla, id: nuevo.id });
    return nuevo.id;
  };

  beforeAll(async () => {
    await cargarEncabezados();
    espia.$on('query', (e: { query: string }) => sentencias.push(e.query));
    // Sembrado (escritura permitida: aún no corre el simulacro). El asesor es el de la equivalencia del fixture.
    const rol = await sembrador.roles.findFirstOrThrow({
      where: { nombre: ROL_ASESOR },
    });
    const usuario = await sembrador.usuarios.create({
      data: {
        nombre: 'Marco',
        apellido_paterno: `ETL2-${sufijo}`,
        correo_electronico: 'marco.hernandez@ejemplo.test',
        rol_id: rol.id,
        activo: true,
      } as never,
    });
    asesorId = usuario.id;
    creados.usuario = usuario.id;
    const regimen = await catalogo('regimen_principal', 'IMSS');
    const ley = await catalogo('ley_probable', 'Ley 73');
    const afore = await catalogo('afore', 'Sura');

    const asesores = new MapaAsesores(
      { 'Lic. Marco Hernández': 'marco.hernandez@ejemplo.test' },
      {
        buscarPorCorreo: () =>
          Promise.resolve({ id: asesorId, activo: true, rol: ROL_ASESOR }),
      },
    );
    // Cliente 1 existe idéntico; cliente 2 existe con otro teléfono y otro nombre.
    for (const [n, cambios] of [
      [1, {}],
      [2, { telefono: '5500000000', nombre: 'Otro' }],
    ] as const) {
      const v = await validarRenglon(
        { fila: 6, celdas: celdas(n) },
        { hoy: HOY, asesores },
      );
      const d = v.datos!;
      const fila = await sembrador.clientes.create({
        data: {
          nombre: d.nombre,
          apellido_paterno: d.apellidoPaterno,
          apellido_materno: d.apellidoMaterno,
          referido_por: d.referidoPor,
          telefono: d.telefono,
          asesor_id: asesorId,
          fecha_ingreso: d.fechaIngreso,
          correo_electronico: d.correoElectronico,
          curp: d.curp,
          rfc: d.rfc,
          fecha_nacimiento: d.fechaNacimiento,
          estado_civil: d.estadoCivil,
          dependientes_economicos: d.dependientesEconomicos,
          regimen_id: regimen,
          nss: d.nss,
          ley_probable_id: ley,
          semanas_imss_reconocidas: d.semanasImssReconocidas,
          semanas_a_recuperar: d.semanasARecuperar,
          tiene_issste: d.tieneIssste,
          afore_id: afore,
          observaciones_generales: d.observacionesGenerales,
          requiere_contadora: d.requiereContadora,
          sexo: d.sexo,
          domicilio: d.domicilio,
          estado: d.estado,
          subdelegacion_imss_probable: d.subdelegacionImssProbable,
          cambio_afore: d.cambioAfore,
          objetivo_cliente: d.objetivoCliente,
          ...cambios,
        },
      });
      creados.clientes.push(fila.id);
    }
  });

  afterAll(async () => {
    if (!URL) return;
    await sembrador.clientes.deleteMany({
      where: { id: { in: creados.clientes } },
    });
    if (creados.usuario)
      await sembrador.usuarios.delete({ where: { id: creados.usuario } });
    for (const c of creados.catalogos)
      await (
        sembrador[c.tabla] as unknown as {
          delete: (a: object) => Promise<unknown>;
        }
      ).delete({ where: { id: c.id } });
    await sembrador.$disconnect();
    await espia.$disconnect();
  });

  it('clasifica contra la base real y no escribe nada: ni una sentencia que no sea lectura, ni un renglón de más o de menos en ninguna tabla', async () => {
    const antes = await conteoDeTodasLasTablas(sembrador);
    expect(antes['clientes']).toBeGreaterThanOrEqual(2);

    const asesores = new MapaAsesores(
      { 'Lic. Marco Hernández': 'marco.hernandez@ejemplo.test' },
      {
        buscarPorCorreo: () =>
          Promise.resolve({ id: asesorId, activo: true, rol: ROL_ASESOR }),
      },
    );
    sentencias.length = 0;
    const r = await simularCarga(
      await libro([
        celdas(1), //                                  ya existe idéntico -> duplicado
        celdas(2), //                                  existe con teléfono y nombre distintos -> inconsistente
        celdas(3), //                                  nuevo
        celdas(4, { CURP: curpDe(3) }), //             CURP repetida en el archivo -> duplicado
        celdas(5, { RFC: rfcDe(3) }), //               RFC repetido en el archivo -> duplicado
        celdas(6, { CURP: 'NOESUNACURP' }), //         rechazado
      ]),
      {
        archivo: 'ficticio.xlsx',
        ejecutor: 'prueba',
        hoy: HOY,
        asesores,
        lectura: new ClientesLecturaPrisma(espia),
      },
    );

    expect(r.totales).toMatchObject({
      leidos: 6,
      nuevos: 1,
      duplicados: 3,
      inconsistentes: 1,
      rechazados: 1,
      conciliado: true,
    });
    expect(r.grupos.inconsistentes[0].camposDiferentes).toEqual([
      'nombre',
      'telefono',
    ]);
    expect(r.grupos.nuevos.map((f) => f.fila)).toEqual([8]);

    // La corrida sí consultó la base...
    expect(sentencias.some((s) => /^\s*SELECT/i.test(s))).toBe(true);
    // ...y no ejecutó nada que no fuera lectura (BEGIN, COMMIT y el SET de solo lectura son del control de la transacción).
    const noLectura = sentencias.filter(
      (s) => !/^\s*(SELECT|BEGIN|COMMIT|SET TRANSACTION READ ONLY)\b/i.test(s),
    );
    expect(noLectura).toEqual([]);
    expect(
      sentencias.filter((s) =>
        /\b(INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|CREATE)\b/i.test(
          s.replace(/"[^"]*"/g, ''),
        ),
      ),
    ).toEqual([]);

    const despues = await conteoDeTodasLasTablas(sembrador);
    expect(despues).toEqual(antes);

    // Nada sensible sale completo.
    const salida =
      JSON.stringify(r) + csvDeSimulacro(r) + resumenDeSimulacro(r);
    for (const n of [1, 2, 3, 4, 5]) {
      expect(salida).not.toContain(curpDe(n));
      expect(salida).not.toContain(rfcDe(n));
      expect(salida).not.toContain(nssDe(n));
    }
  });

  it('el comando: imprime solo conteos, escribe los dos archivos enmascarados fuera del repo y no cambia ninguna tabla', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'etl-cli-'));
    try {
      const excel = join(dir, 'ficticio.xlsx');
      writeFileSync(
        excel,
        await libro([
          celdas(1),
          celdas(2),
          celdas(3),
          celdas(4, { CURP: curpDe(3) }),
          celdas(6, { CURP: 'NOESUNACURP' }),
        ]),
      );
      const antes = await conteoDeTodasLasTablas(sembrador);
      const salida: string[] = [];
      const codigo = await ejecutar(
        [
          '--excel',
          excel,
          '--salida',
          join(dir, 'reporte'),
          '--equivalencias',
          '{"Lic. Marco Hernández":"marco.hernandez@ejemplo.test"}',
        ],
        { DATABASE_URL: URL },
        (l) => salida.push(l),
      );
      expect(codigo).toBe(0);
      const consola = salida.join('\n');
      expect(consola).toMatch(/Nuevos: 1/);
      expect(consola).toMatch(/Duplicados: 2/);
      expect(consola).toMatch(/Inconsistentes: 1/);
      expect(consola).toMatch(/Rechazados: 1/);
      const archivos =
        consola +
        readFileSync(join(dir, 'reporte', 'simulacro.csv'), 'utf8') +
        readFileSync(join(dir, 'reporte', 'simulacro-resumen.txt'), 'utf8');
      for (const n of [1, 2, 3, 4]) {
        expect(archivos).not.toContain(curpDe(n));
        expect(archivos).not.toContain(rfcDe(n));
        expect(archivos).not.toContain(nssDe(n));
      }
      expect(await conteoDeTodasLasTablas(sembrador)).toEqual(antes);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('la base misma rechaza una escritura dentro de la transacción de lectura (defensa en profundidad)', async () => {
    await expect(
      espia.$transaction(async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        await tx.clientes.deleteMany({
          where: { id: { in: creados.clientes } },
        });
      }),
    ).rejects.toThrow(/read-only transaction/i);
    expect(
      await sembrador.clientes.count({
        where: { id: { in: creados.clientes } },
      }),
    ).toBe(2);
  });
});
