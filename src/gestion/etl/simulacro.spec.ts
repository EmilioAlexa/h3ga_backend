import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  EQUIVALENCIAS,
  HOY,
  cargarEncabezados,
  celdas,
  curpDe,
  libro,
  nssDe,
  rfcDe,
} from '../../../test/etl-simulacro-base';
import { ClientesLecturaPrisma } from './clientes-lectura';
import { MapaAsesores, UsuarioBuscado } from './mapa-asesores';
import {
  ClienteExistente,
  ClientesLectura,
  depurarTexto,
  IdentificadoresBuscados,
  ResultadoSimulacro,
  simularCarga,
} from './simulacro';
import {
  csvDeSimulacro,
  escribirSimulacro,
  resumenDeSimulacro,
} from './simulacro-reporte';
import { DatosCliente } from './tipos';
import { validarRenglon } from './validador-renglon';

// Corrida de prueba (simulacro) de la importación. Todo ficticio: CURP, RFC, NSS y nombres inventados.
const USUARIOS: Record<string, UsuarioBuscado> = {
  'marco.hernandez@ejemplo.test': {
    id: 'uuid-marco',
    activo: true,
    rol: 'asesor',
  },
  'ana.hernandez@ejemplo.test': { id: 'uuid-ana', activo: true, rol: 'asesor' },
};
const asesores = () =>
  new MapaAsesores(EQUIVALENCIAS, {
    buscarPorCorreo: (c) => Promise.resolve(USUARIOS[c] ?? null),
  });

beforeAll(cargarEncabezados);

// Lo que la base guardaría de un renglón: se deriva del propio validador para no desfasarse de sus reglas.
async function existenteDe(
  n: number,
  cambios: Partial<ClienteExistente> = {},
  c: Record<string, unknown> = {},
): Promise<ClienteExistente> {
  const v = await validarRenglon(
    { fila: 6, celdas: celdas(n, c) },
    { hoy: HOY, asesores: asesores() },
  );
  const d = v.datos as DatosCliente;
  return {
    id: `db-${n}`,
    curp: d.curp,
    rfc: d.rfc,
    nss: d.nss,
    nombre: d.nombre,
    apellidoPaterno: d.apellidoPaterno,
    apellidoMaterno: d.apellidoMaterno,
    referidoPor: d.referidoPor,
    telefono: d.telefono,
    correoElectronico: d.correoElectronico,
    asesorId: d.asesorId,
    fechaIngreso: d.fechaIngreso,
    fechaNacimiento: d.fechaNacimiento,
    estadoCivil: d.estadoCivil,
    dependientesEconomicos: d.dependientesEconomicos,
    regimen: d.regimen,
    leyProbable: d.leyProbable,
    afore: d.afore,
    semanasImssReconocidas: d.semanasImssReconocidas,
    semanasARecuperar: d.semanasARecuperar,
    tieneIssste: d.tieneIssste,
    requiereContadora: d.requiereContadora,
    sexo: d.sexo,
    observacionesGenerales: d.observacionesGenerales,
    ...cambios,
  };
}

// Base de prueba: solo sabe buscar. Registra cada llamada para comprobar qué se consultó.
function lecturaFalsa(existentes: ClienteExistente[] = []) {
  const llamadas: IdentificadoresBuscados[] = [];
  const lectura: ClientesLectura = {
    buscarPorIdentificadores: (ids) => {
      llamadas.push(ids);
      return Promise.resolve(
        existentes.filter(
          (e) =>
            (e.curp && ids.curps.includes(e.curp)) ||
            (e.rfc && ids.rfcs.includes(e.rfc)) ||
            (e.nss && ids.nss.includes(e.nss)),
        ),
      );
    },
  };
  return { lectura, llamadas };
}

const correr = async (
  renglones: Record<string, unknown>[],
  existentes: ClienteExistente[] = [],
  vacios = 0,
) => {
  const { lectura, llamadas } = lecturaFalsa(existentes);
  const r = await simularCarga(await libro(renglones, vacios), {
    archivo: 'ficticio.xlsx',
    ejecutor: 'comando',
    hoy: HOY,
    asesores: asesores(),
    lectura,
  });
  return { r, llamadas };
};
const filas = (r: ResultadoSimulacro, g: keyof ResultadoSimulacro['grupos']) =>
  r.grupos[g].map((f) => f.fila);

describe('simularCarga: clasificación', () => {
  it('renglones limpios y base vacía: todos nuevos, y la base se consulta una sola vez', async () => {
    const { r, llamadas } = await correr([celdas(1), celdas(2), celdas(3)]);
    expect(r.totales).toMatchObject({
      leidos: 3,
      nuevos: 3,
      duplicados: 0,
      inconsistentes: 0,
      rechazados: 0,
      conciliado: true,
      consultasABase: 1,
    });
    expect(filas(r, 'nuevos')).toEqual([6, 7, 8]);
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0].curps).toHaveLength(3);
  });

  it('CURP repetida en el archivo: el segundo es duplicado y cita la fila del primero', async () => {
    const { r } = await correr([celdas(1), celdas(2, { CURP: curpDe(1) })]);
    expect(filas(r, 'nuevos')).toEqual([6]);
    expect(r.grupos.duplicados).toHaveLength(1);
    expect(r.grupos.duplicados[0]).toMatchObject({ fila: 7, filaOriginal: 6 });
    expect(r.grupos.duplicados[0].motivos[0]).toMatch(
      /CURP duplicado en el archivo/,
    );
  });

  it('RFC repetido en el archivo con otra CURP: duplicado', async () => {
    const { r } = await correr([celdas(1), celdas(2, { RFC: rfcDe(1) })]);
    expect(filas(r, 'nuevos')).toEqual([6]);
    expect(r.grupos.duplicados[0]).toMatchObject({ fila: 7, filaOriginal: 6 });
    expect(r.grupos.duplicados[0].motivos[0]).toMatch(
      /RFC duplicado en el archivo/,
    );
  });

  it('NSS repetido en el archivo: duplicado (regla del núcleo)', async () => {
    const { r } = await correr([celdas(1), celdas(2, { NSS: nssDe(1) })]);
    expect(filas(r, 'duplicados')).toEqual([7]);
    expect(r.grupos.duplicados[0].motivos[0]).toMatch(
      /NSS duplicado en el archivo/,
    );
  });

  it('los duplicados del archivo no se consultan en la base', async () => {
    const { llamadas } = await correr([
      celdas(1),
      celdas(2, { CURP: curpDe(1) }),
      celdas(3, { CURP: 'basura' }),
    ]);
    expect(llamadas[0].curps).toEqual([curpDe(1)]);
  });

  it('ya existe en la base con los mismos datos: duplicado', async () => {
    const { r } = await correr([celdas(1)], [await existenteDe(1)]);
    expect(r.grupos.duplicados).toHaveLength(1);
    expect(r.grupos.duplicados[0]).toMatchObject({
      fila: 6,
      coincidePor: ['curp', 'rfc', 'nss'],
      camposDiferentes: [],
    });
    expect(r.grupos.duplicados[0].motivos[0]).toMatch(/mismos datos/);
    expect(r.grupos.inconsistentes).toHaveLength(0);
  });

  it('diferencias solo de mayúsculas, espacios o vacío contra null no cuentan', async () => {
    const base = await existenteDe(1);
    const e = {
      ...base,
      nombre: ` ${base.nombre.toUpperCase()} `,
      observacionesGenerales: null,
      apellidoMaterno: `  ${base.apellidoMaterno!.toUpperCase()}`,
    };
    const { r } = await correr([celdas(1)], [e]);
    expect(r.grupos.duplicados).toHaveLength(1);
  });

  it('la base con el formato del Excel (Casado (a), Sí, H) no produce diferencias falsas', async () => {
    const e = await existenteDe(1, {
      estadoCivil: 'Casado (a)',
      sexo: 'H',
      tieneIssste: 'NO',
      requiereContadora: 'No',
    });
    const { r } = await correr([celdas(1)], [e]);
    expect(r.grupos.duplicados).toHaveLength(1);
    expect(r.grupos.inconsistentes).toHaveLength(0);
  });

  it('la base con el formato del alta (enum en minúsculas) tampoco', async () => {
    const e = await existenteDe(1, {
      estadoCivil: 'casado',
      sexo: 'hombre',
      tieneIssste: 'no',
      requiereContadora: 'no',
    });
    const { r } = await correr([celdas(1)], [e]);
    expect(r.grupos.duplicados).toHaveLength(1);
  });

  it('un valor realmente distinto en esos campos sí se reporta', async () => {
    const e = await existenteDe(1, {
      estadoCivil: 'Soltero (a)',
      sexo: 'mujer',
      tieneIssste: 'Sí',
      requiereContadora: 'por_confirmar',
    });
    const { r } = await correr([celdas(1)], [e]);
    expect(r.grupos.inconsistentes[0].camposDiferentes).toEqual([
      'sexo',
      'estado_civil',
      'tiene_issste',
      'requiere_contadora',
    ]);
  });

  it('misma CURP con datos distintos: inconsistente y lista los campos que difieren, sin sus valores', async () => {
    const e = await existenteDe(1, {
      telefono: '5500000000',
      afore: 'Otra Afore',
      semanasImssReconocidas: 10,
    });
    const { r } = await correr([celdas(1)], [e]);
    expect(filas(r, 'inconsistentes')).toEqual([6]);
    expect(r.grupos.inconsistentes[0].camposDiferentes).toEqual([
      'telefono',
      'afore',
      'semanas_imss_reconocidas',
    ]);
    expect(r.grupos.inconsistentes[0].coincidePor).toContain('curp');
    const todo = JSON.stringify(r) + csvDeSimulacro(r) + resumenDeSimulacro(r);
    expect(todo).not.toContain('5500000000');
    expect(todo).not.toContain('Otra Afore');
  });

  it('mismo RFC pero otra CURP en la base: inconsistente por rfc, con curp entre los campos que difieren', async () => {
    const e = await existenteDe(1, { curp: curpDe(99), nss: null });
    const { r } = await correr([celdas(1)], [e]);
    expect(r.grupos.inconsistentes[0].coincidePor).toEqual(['rfc']);
    expect(r.grupos.inconsistentes[0].camposDiferentes).toEqual(
      expect.arrayContaining(['curp', 'nss']),
    );
  });

  it('coincide con dos clientes distintos de la base: inconsistente', async () => {
    const a = await existenteDe(1, { id: 'db-a', rfc: null, nss: null });
    const b = await existenteDe(1, { id: 'db-b', curp: null, nss: null });
    const { r } = await correr([celdas(1)], [a, b]);
    expect(r.grupos.inconsistentes[0].motivos[0]).toMatch(
      /2 clientes distintos/,
    );
  });

  it('rechazados con su motivo: CURP inválida, asesor sin equivalencia y nombre de una sola palabra', async () => {
    const { r, llamadas } = await correr([
      celdas(1, { CURP: 'NOESUNACURP' }),
      celdas(2, { Asesor: 'Lic. Nadie Inventado' }),
      celdas(3, { 'Nombre del cliente': 'Madonna' }),
      celdas(4),
    ]);
    expect(filas(r, 'rechazados')).toEqual([6, 7, 8]);
    expect(r.grupos.rechazados[0].motivos[0]).toMatch(/^CURP: /);
    expect(r.grupos.rechazados[1].motivos[0]).toMatch(/^Asesor: /);
    expect(r.grupos.rechazados[2].motivos[0]).toMatch(/^Nombre del cliente: /);
    expect(filas(r, 'nuevos')).toEqual([9]);
    expect(llamadas[0].curps).toEqual([curpDe(4)]);
  });

  it('todo rechazado: no se consulta la base', async () => {
    const { r, llamadas } = await correr([celdas(1, { CURP: '' })]);
    expect(r.totales.consultasABase).toBe(0);
    expect(llamadas).toHaveLength(0);
  });

  it('conciliación: los cuatro grupos suman los leídos y los restos de fórmulas no cuentan', async () => {
    const { r } = await correr(
      [
        celdas(1),
        celdas(2, { CURP: curpDe(1) }),
        celdas(3, { CURP: '' }),
        celdas(4),
      ],
      [await existenteDe(4, { telefono: '1' })],
      3,
    );
    expect(r.totales).toMatchObject({
      leidos: 4,
      nuevos: 1,
      duplicados: 1,
      inconsistentes: 1,
      rechazados: 1,
      renglonesVaciosIgnorados: 3,
      conciliado: true,
    });
  });

  it('un archivo con otra forma sigue fallando como error del archivo', async () => {
    await expect(
      simularCarga(Buffer.from('no es excel'), {
        archivo: 'x',
        ejecutor: 'x',
        hoy: HOY,
        asesores: asesores(),
        lectura: lecturaFalsa().lectura,
      }),
    ).rejects.toThrow(/Excel/);
  });
});

describe('simulacro: reporte enmascarado', () => {
  it('ni el resultado, ni el CSV, ni el resumen traen CURP, RFC o NSS completos; sí los últimos 4', async () => {
    const { r } = await correr(
      [
        celdas(1),
        celdas(2, { CURP: curpDe(1) }),
        celdas(3, { Asesor: 'Lic. Nadie' }),
        celdas(4),
        celdas(5, { CURP: 'abc' }),
      ],
      [await existenteDe(4, { telefono: '1' })],
    );
    const salida =
      JSON.stringify(r) + csvDeSimulacro(r) + resumenDeSimulacro(r);
    for (const n of [1, 2, 3, 4, 5]) {
      expect(salida).not.toContain(curpDe(n));
      expect(salida).not.toContain(rfcDe(n));
      expect(salida).not.toContain(nssDe(n));
    }
    expect(salida).toContain(curpDe(1).slice(-4));
    expect(r.grupos.nuevos[0].curp).toBe('•'.repeat(14) + curpDe(1).slice(-4));
    // También del renglón rechazado: lo que trae crudo se enmascara.
    expect(r.grupos.rechazados.find((f) => f.fila === 10)!.curp).toBe('•••');
  });

  it('un CURP, RFC o NSS que se cuele en un motivo se enmascara', async () => {
    const t = depurarTexto(`algo ${curpDe(7)} y ${rfcDe(7)} y ${nssDe(7)} fin`);
    expect(t).not.toContain(curpDe(7));
    expect(t).not.toContain(rfcDe(7));
    expect(t).not.toContain(nssDe(7));
  });

  it('el CSV lleva BOM, una fila por renglón, y neutraliza textos que parecen fórmulas', async () => {
    const { r } = await correr([celdas(1), celdas(2, { Asesor: '=CMD()' })]);
    const csv = csvDeSimulacro(r);
    expect(csv.startsWith('﻿grupo,fila,id_excel,curp,rfc,nss,motivos')).toBe(
      true,
    );
    expect(csv.trim().split('\n')).toHaveLength(3);
    expect(csv).not.toMatch(/,=CMD/);
  });

  it('escribirSimulacro deja simulacro.csv y el resumen con los cuatro grupos', async () => {
    const { r } = await correr([
      celdas(1),
      celdas(2, { CURP: curpDe(1) }),
      celdas(3, { CURP: '' }),
    ]);
    const dir = mkdtempSync(join(tmpdir(), 'simulacro-'));
    try {
      const { csv, resumen } = await escribirSimulacro(dir, r);
      expect(readFileSync(csv, 'utf8')).toContain('nuevos,6');
      const texto = readFileSync(resumen, 'utf8');
      expect(texto).toContain('no se escribió nada en la base');
      expect(texto).toMatch(/Nuevos:\s+1/);
      expect(texto).toMatch(/Duplicados:\s+1/);
      expect(texto).toMatch(/Rechazados:\s+1/);
      expect(texto).toMatch(/Conciliación: OK/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('garantía de solo lectura', () => {
  it('el puerto hacia la base expone un único método y es de consulta', () => {
    const real = new ClientesLecturaPrisma({
      $transaction: () => Promise.resolve([]),
    } as never);
    expect(
      Object.getOwnPropertyNames(Object.getPrototypeOf(real)).filter(
        (p) => p !== 'constructor',
      ),
    ).toEqual(['buscarPorIdentificadores']);
  });

  it('la lectura de Prisma abre una transacción READ ONLY y solo usa findMany: cualquier otra operación falla la prueba', async () => {
    const operaciones: string[] = [];
    const prohibida = (nombre: string) => () => {
      throw new Error(`ESCRITURA PROHIBIDA: ${nombre}`);
    };
    const modelo = {
      findMany: () => {
        operaciones.push('findMany');
        return Promise.resolve([]);
      },
      create: prohibida('create'),
      createMany: prohibida('createMany'),
      update: prohibida('update'),
      updateMany: prohibida('updateMany'),
      upsert: prohibida('upsert'),
      delete: prohibida('delete'),
      deleteMany: prohibida('deleteMany'),
    };
    const tx = {
      clientes: modelo,
      $executeRaw: (sql: TemplateStringsArray) => {
        operaciones.push(`raw:${sql.join('?')}`);
        return Promise.resolve(0);
      },
      $executeRawUnsafe: prohibida('$executeRawUnsafe'),
      $queryRawUnsafe: prohibida('$queryRawUnsafe'),
    };
    const db = {
      $transaction: (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    };
    const lectura = new ClientesLecturaPrisma(db as never);
    const { r } = await (async () => {
      const resultado = await simularCarga(
        await libro([celdas(1), celdas(2)]),
        {
          archivo: 'x.xlsx',
          ejecutor: 'comando',
          hoy: HOY,
          asesores: asesores(),
          lectura,
        },
      );
      return { r: resultado };
    })();
    expect(r.totales.nuevos).toBe(2);
    expect(operaciones[0]).toBe('raw:SET TRANSACTION READ ONLY');
    expect(operaciones.slice(1).every((o) => o === 'findMany')).toBe(true);
  });
});
