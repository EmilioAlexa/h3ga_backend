import { randomUUID } from 'node:crypto';
import { BaseTramites, iniciarBase } from './tramites-base';

// Regla D2 (aprobada por Gael) contra PostgreSQL de pruebas real: al pasar la etapa 2 a Finalizado se copian al cliente los datos
// corregidos de las correcciones F2 (CURP, RFC, nacimiento, sexo, nombre), en la misma transacción del cambio de estatus. Casos:
// dato válido, inválido, vacío, igual, CURP repetida, última corrección, otras etapas, otros estatus y reversión total ante un fallo.
jest.setTimeout(180_000);

const T = {
  curp: 'Corrección de CURP',
  rfc: 'Corrección de RFC',
  nacimiento: 'Corrección de Fecha o Lugar de Nacimiento',
  sexo: 'Corrección de Sexo / Género',
  nombre: 'Corrección de Nombre y/o Apellidos',
  acta: 'Corrección de Acta de Nacimiento',
} as const;
const ORIGINAL = { rfc: 'AAAA010101AB1', fecha_nacimiento: new Date('1980-01-01T00:00:00Z'), sexo: 'hombre' };

describe('Trámites: copia de las correcciones F2 al cliente al finalizar la etapa 2', () => {
  let b: BaseTramites;
  let finalizado: number;
  let enProceso: number;
  const sufijo = randomUUID().slice(0, 6);
  // CURP con formato válido y única por corrida (tres letras al azar) y por cliente (la letra n): hay un índice único de CURP en una
  // base que pueden compartir otras corridas.
  const azar = Array.from({ length: 3 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
  const curpN = (inicial: string, n: number) => `${azar}${String.fromCharCode(65 + n)}010101HQ${inicial}${azar}01`;
  let contador = 0;
  const originales = new Map<string, Record<string, unknown>>();
  const ruta = (c: string, e: string) => `/clientes/${c}/etapas/${e}`;
  const cliente = async (s: string, extra: Record<string, unknown> = {}) => {
    const datos = { ...ORIGINAL, curp: curpN('A', contador++), ...extra };
    const id = await b.cliente(b.asesorA, s, datos);
    originales.set(id, { ...datos, nombre: 'Rosa' });
    return id;
  };
  const intacto = (c: string) => originales.get(c)!;
  const finalizar = (c: string, e: string) => b.patch(ruta(c, e), b.tokens.A, { estatus_id: finalizado });
  const fila = (c: string) => b.prisma.clientes.findUniqueOrThrow({ where: { id: c } });

  beforeAll(async () => {
    b = await iniciarBase('D2');
    finalizado = (await b.prisma.estatus_tramite.findFirstOrThrow({ where: { nombre: 'Finalizado' } })).id;
    enProceso = (await b.prisma.estatus_tramite.findFirstOrThrow({ where: { nombre: 'En proceso asesor' } })).id;
  }, 90_000);
  afterAll(async () => {
    if (b) {
      await b.limpiar();
    }
  }, 180_000);

  it('copia los cinco campos corregidos (CURP y RFC en mayúsculas) y deja la etapa Finalizada', async () => {
    const c = await cliente('todo');
    await b.corregir(c, T.curp, { dato_correcto: curpN('B', 0).toLowerCase() });
    await b.corregir(c, T.rfc, { dato_correcto: 'bbbb020202cd2' });
    await b.corregir(c, T.nacimiento, { dato_correcto: '1970-05-17' });
    await b.corregir(c, T.sexo, { dato_correcto: 'mujer' });
    await b.corregir(c, T.nombre, { dato_correcto: '  María José ' });
    const e = await b.etapa(c, 2, 'En proceso asesor', 50);
    await finalizar(c, e).expect(200);
    expect(await fila(c)).toMatchObject({ curp: curpN('B', 0), rfc: 'BBBB020202CD2', fecha_nacimiento: new Date('1970-05-17T00:00:00Z'), sexo: 'mujer', nombre: 'María José' });
    expect(await b.prisma.etapas_tramite.findUniqueOrThrow({ where: { id: e } })).toMatchObject({ estatus_id: finalizado, avance_porcentaje: 100 });
    expect(await b.prisma.etapas_tramite_historial.count({ where: { etapa_tramite_id: e } })).toBe(1);
  });

  it('un dato inválido se omite (no se sobrescribe) y el resto se copia; la etapa queda Finalizada', async () => {
    const c = await cliente('invalido');
    await b.corregir(c, T.curp, { dato_correcto: 'CURP-MALA' });
    await b.corregir(c, T.nacimiento, { dato_correcto: '1980-02-30' });
    await b.corregir(c, T.sexo, { dato_correcto: 'otro' });
    await b.corregir(c, T.rfc, { dato_correcto: 'cccc030303ef3' });
    const e = await b.etapa(c, 2, 'En proceso asesor', 50);
    await finalizar(c, e).expect(200);
    expect(await fila(c)).toMatchObject({ ...intacto(c), rfc: 'CCCC030303EF3' });
    expect((await b.prisma.etapas_tramite.findUniqueOrThrow({ where: { id: e } })).estatus_id).toBe(finalizado);
  });

  it.each([null, '', '   '])('un dato vacío (%j) no sobrescribe el valor del cliente', async (vacio) => {
    const c = await cliente(`vacio${String(vacio).length}`);
    for (const t of [T.curp, T.rfc, T.nacimiento, T.sexo, T.nombre]) await b.corregir(c, t, { dato_correcto: vacio });
    const e = await b.etapa(c, 2, 'En proceso asesor', 50);
    await finalizar(c, e).expect(200);
    expect(await fila(c)).toMatchObject(intacto(c));
  });

  it('un dato igual al actual no cambia nada (CURP sin distinguir mayúsculas)', async () => {
    const c = await cliente('igual');
    await b.corregir(c, T.curp, { dato_correcto: String(intacto(c).curp).toLowerCase() });
    await b.corregir(c, T.sexo, { dato_correcto: 'hombre' });
    await b.corregir(c, T.nombre, { dato_correcto: 'Rosa' });
    const e = await b.etapa(c, 2, 'En proceso asesor', 50);
    await finalizar(c, e).expect(200);
    expect(await fila(c)).toMatchObject(intacto(c));
  });

  it('con varias correcciones del mismo tipo vale la última capturada', async () => {
    const c = await cliente('ultima');
    await b.corregir(c, T.sexo, { dato_correcto: 'mujer' });
    await b.corregir(c, T.sexo, { dato_correcto: 'hombre' });
    await b.corregir(c, T.nombre, { dato_correcto: 'Primero' });
    await b.corregir(c, T.nombre, { dato_correcto: 'Segundo' });
    const e = await b.etapa(c, 2, 'En proceso asesor', 50);
    await finalizar(c, e).expect(200);
    expect(await fila(c)).toMatchObject({ sexo: 'hombre', nombre: 'Segundo' });
  });

  it('una CURP que ya tiene otro cliente se omite y el resto sigue', async () => {
    const duena = curpN('C', 1);
    await cliente('duena', { curp: duena });
    const c = await cliente('repetida');
    await b.corregir(c, T.curp, { dato_correcto: duena });
    await b.corregir(c, T.sexo, { dato_correcto: 'mujer' });
    const e = await b.etapa(c, 2, 'En proceso asesor', 50);
    await finalizar(c, e).expect(200);
    expect(await fila(c)).toMatchObject({ curp: intacto(c).curp, sexo: 'mujer' });
  });

  it('las correcciones que no modifican el expediente (Acta) no tocan al cliente', async () => {
    const c = await cliente('acta');
    await b.corregir(c, T.acta, { dato_correcto: 'lo que sea' });
    const e = await b.etapa(c, 2, 'En proceso asesor', 50);
    await finalizar(c, e).expect(200);
    expect(await fila(c)).toMatchObject(intacto(c));
  });

  it('finalizar otra etapa (paso 3) no copia nada', async () => {
    const c = await cliente('paso3');
    await b.corregir(c, T.sexo, { dato_correcto: 'mujer' });
    const e = await b.etapa(c, 3, 'En proceso asesor', 50);
    await finalizar(c, e).expect(200);
    expect((await fila(c)).sexo).toBe('hombre');
  });

  it('la etapa 2 que pasa a otro estatus (no Finalizado) no copia nada', async () => {
    const c = await cliente('enproceso');
    await b.corregir(c, T.sexo, { dato_correcto: 'mujer' });
    const e = await b.etapa(c, 2, 'Por iniciar', 10);
    await b.patch(ruta(c, e), b.tokens.A, { estatus_id: enProceso, avance_porcentaje: 40 }).expect(200);
    expect((await fila(c)).sexo).toBe('hombre');
  });

  it('si la etapa 2 ya estaba Finalizada y se vuelve a guardar sin cambiar de estatus, no se copia de nuevo', async () => {
    const c = await cliente('yafin');
    const e = await b.etapa(c, 2, 'Finalizado', 100);
    await b.corregir(c, T.sexo, { dato_correcto: 'mujer' });
    await b.patch(ruta(c, e), b.tokens.A, { accion_a_realizar: 'nota' }).expect(200);
    expect((await fila(c)).sexo).toBe('hombre');
  });

  it('un cliente pausado responde 409 y no cambia nada', async () => {
    const c = await cliente('pausado', { pausado: true });
    await b.corregir(c, T.sexo, { dato_correcto: 'mujer' });
    const e = await b.etapa(c, 2, 'En proceso asesor', 50);
    await finalizar(c, e).expect(409);
    expect((await fila(c)).sexo).toBe('hombre');
    expect((await b.prisma.etapas_tramite.findUniqueOrThrow({ where: { id: e } })).estatus_id).toBe(enProceso);
  });

  it('un fallo al copiar revierte TODO: la etapa sigue en su estatus, sin historial, sin fecha y el cliente intacto', async () => {
    // Sin DDL en la base compartida: solo en este proceso, la transacción real del cambio de estatus recibe un cliente de Prisma cuyo
    // UPDATE de clientes falla. Lo demás (etapa, historial, bloqueos) corre de verdad y se revierte con ROLLBACK de PostgreSQL.
    const original = b.prisma.$transaction.bind(b.prisma) as (fn: (tx: any) => Promise<unknown>, ...resto: unknown[]) => Promise<unknown>;
    const espia = jest.spyOn(b.prisma, '$transaction').mockImplementation(((fn: (tx: any) => Promise<unknown>, ...resto: unknown[]) =>
      original(
        (tx) =>
          fn(
            new Proxy(tx, {
              get: (destino, propiedad) =>
                propiedad === 'clientes' ? { ...destino.clientes, update: () => Promise.reject(new Error('falla simulada')) } : destino[propiedad],
            }),
          ),
        ...resto,
      )) as never);
    const c = await cliente('rollback');
    await b.corregir(c, T.sexo, { dato_correcto: 'mujer' });
    await b.corregir(c, T.nombre, { dato_correcto: `FALLA-${sufijo}` });
    const e = await b.etapa(c, 2, 'En proceso asesor', 50);
    let r;
    try {
      r = await finalizar(c, e);
    } finally {
      espia.mockRestore();
    }
    expect(r.status).toBe(500);
    expect(await fila(c)).toMatchObject(intacto(c));
    expect(await b.prisma.etapas_tramite.findUniqueOrThrow({ where: { id: e } })).toMatchObject({ estatus_id: enProceso, avance_porcentaje: 50, fecha_completada: null });
    expect(await b.prisma.etapas_tramite_historial.count({ where: { etapa_tramite_id: e } })).toBe(0);
  });

  it('dos finalizaciones simultáneas de la misma etapa no dejan datos a medias', async () => {
    const c = await cliente('carrera');
    await b.corregir(c, T.sexo, { dato_correcto: 'mujer' });
    const e = await b.etapa(c, 2, 'En proceso asesor', 50);
    const [x, y] = await Promise.all([finalizar(c, e), finalizar(c, e)]);
    expect([x.status, y.status]).toEqual([200, 200]);
    expect((await fila(c)).sexo).toBe('mujer');
    expect(await b.prisma.etapas_tramite_historial.count({ where: { etapa_tramite_id: e } })).toBe(1);
  });
});
