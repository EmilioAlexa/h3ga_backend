import { randomUUID } from 'node:crypto';
import { textoDePdf } from './texto-de-pdf';
import { BaseTramites, iniciarBase } from './tramites-base';

// Alta, edición y baja de correcciones F2 (rutas de Isaac) contra PostgreSQL de pruebas real. Portadas de CP-29/CP-31 (alta y
// validación del dato_correcto), CP-105 a CP-111 (PATCH, roles, PDF del F0, sin 500) y CP-188 a CP-191 (baja), más: solo el asesor
// (auxiliar, administrador y financiero 403), cliente pausado 409, el expediente (clientes) intacto y la concurrencia. Crea sus
// datos y los borra.
jest.setTimeout(180_000);

const NSS = 'Unificación de NSS (Duplicidad / Multiplicidad)';
const CURP = 'PEPJ700517HQRRRN09';
const CURP2 = 'GOMA800101MQRMRN05';
interface Correccion {
  id: string;
  cliente_id: string;
  tipo_correccion_id: number;
  observaciones: string | null;
  tiempo_promedio: string | null;
  dato_actual: string | null;
  dato_correcto: string | null;
}

describe('Trámites: escritura de correcciones con PostgreSQL de pruebas', () => {
  let b: BaseTramites;
  const rutaDe = (c: string, id?: string) => `/clientes/${c}/correcciones${id ? `/${id}` : ''}`;
  const crear = async (c: string, tipo: string, extra: object = {}, token = b.tokens.A) => {
    const r = await b.post(rutaDe(c), token, { tipo_correccion_id: await b.tipo(tipo), ...extra }).expect(201);
    return r.body as Correccion;
  };
  const enBase = (id: string) => b.prisma.correcciones_cliente.findUniqueOrThrow({ where: { id } });
  const contar = (c: string) => b.prisma.correcciones_cliente.count({ where: { cliente_id: c } });

  beforeAll(async () => {
    b = await iniciarBase('ESCR');
  }, 90_000);
  afterAll(async () => {
    if (b) await b.limpiar();
  }, 180_000);

  describe('POST', () => {
    it('CP-29 alta con dato_actual y dato_correcto: 201 con la fila, sin espacios en dato_correcto; la fila queda en la base', async () => {
      const c = await b.cliente(b.asesorA, 'p1');
      const r = await b.post(rutaDe(c), b.tokens.A, { tipo_correccion_id: await b.tipo('Corrección de CURP'), dato_actual: 'ABCD000000HXXXXX00', dato_correcto: `  ${CURP} `, observaciones: 'obs', tiempo_promedio: '10 días' }).expect(201);
      expect(r.body).toEqual({ id: expect.any(String), cliente_id: c, tipo_correccion_id: await b.tipo('Corrección de CURP'), observaciones: 'obs', tiempo_promedio: '10 días', dato_actual: 'ABCD000000HXXXXX00', dato_correcto: CURP });
      expect(await enBase(r.body.id)).toEqual(r.body);
    });

    it('un alta mínima (solo el tipo) en un tipo libre guarda nulls', async () => {
      const c = await b.cliente(b.asesorA, 'p2');
      const x = await crear(c, 'Otro');
      expect(x).toMatchObject({ cliente_id: c, observaciones: null, tiempo_promedio: null, dato_actual: null, dato_correcto: null });
    });

    it('CP-29/31 los tipos que modifican el expediente exigen dato_correcto con su formato; si no, 400 y no se crea nada', async () => {
      const c = await b.cliente(b.asesorA, 'p3');
      const casos: Array<[string, unknown]> = [
        ['Corrección de CURP', undefined],
        ['Corrección de CURP', 'no-es-curp'],
        ['Corrección de CURP', '   '],
        ['Corrección de RFC', 'RFC-MALO'],
        ['Corrección de Fecha o Lugar de Nacimiento', '1980-02-30'],
        ['Corrección de Sexo / Género', 'otro'],
        ['Corrección de Nombre y/o Apellidos', ''],
      ];
      for (const [tipo, dato] of casos) {
        const r = await b.post(rutaDe(c), b.tokens.A, { tipo_correccion_id: await b.tipo(tipo), dato_correcto: dato });
        expect({ tipo, dato, estado: r.status }).toEqual({ tipo, dato, estado: 400 });
      }
      expect(await contar(c)).toBe(0);
      for (const [tipo, dato] of [['Corrección de RFC', 'PEPJ700517AB1'], ['Corrección de Fecha o Lugar de Nacimiento', '1980-02-29'], ['Corrección de Sexo / Género', 'mujer'], ['Corrección de Nombre y/o Apellidos', 'María']]) {
        await crear(c, tipo, { dato_correcto: dato });
      }
      expect(await contar(c)).toBe(4);
    });

    it('crear NO modifica el expediente: CURP, RFC, nacimiento, sexo y nombre del cliente quedan igual', async () => {
      const c = await b.cliente(b.asesorA, 'p4', { curp: CURP2, rfc: null, sexo: 'hombre', nombre: 'Rosa' });
      const antes = await b.prisma.clientes.findUniqueOrThrow({ where: { id: c } });
      await crear(c, 'Corrección de CURP', { dato_correcto: CURP });
      await crear(c, 'Corrección de Sexo / Género', { dato_correcto: 'mujer' });
      await crear(c, 'Corrección de Nombre y/o Apellidos', { dato_correcto: 'Otra' });
      expect(await b.prisma.clientes.findUniqueOrThrow({ where: { id: c } })).toEqual(antes);
    });

    it('un tipo inexistente o con tipo no entero da 400', async () => {
      const c = await b.cliente(b.asesorA, 'p5');
      await b.post(rutaDe(c), b.tokens.A, { tipo_correccion_id: 9999 }).expect(400);
      await b.post(rutaDe(c), b.tokens.A, { tipo_correccion_id: 'x' }).expect(400);
      await b.post(rutaDe(c), b.tokens.A, {}).expect(400);
      expect(await contar(c)).toBe(0);
    });

    it('el cliente del cuerpo se ignora/rechaza: no se puede crear una corrección en otro cliente por el cuerpo', async () => {
      const c = await b.cliente(b.asesorA, 'p6');
      const otro = await b.cliente(b.asesorA, 'p6b');
      await b.post(rutaDe(c), b.tokens.A, { tipo_correccion_id: await b.tipo('Otro'), cliente_id: otro }).expect(400);
      expect(await contar(otro)).toBe(0);
    });

    it('CP-35 asesor ajeno 404, cliente inexistente 404, auxiliar (aun autorizado), administrador y financiero 403, sin token 401', async () => {
      const c = await b.cliente(b.asesorA, 'p7');
      await b.autorizar(c, b.auxiliar, true);
      const cuerpo = { tipo_correccion_id: await b.tipo('Otro') };
      await b.post(rutaDe(c), b.tokens.B, cuerpo).expect(404);
      await b.post(rutaDe(randomUUID()), b.tokens.A, cuerpo).expect(404);
      await b.post(rutaDe('no-es-uuid'), b.tokens.A, cuerpo).expect(404);
      for (const t of [b.tokens.aux, b.tokens.admin, b.tokens.fin]) await b.post(rutaDe(c), t, cuerpo).expect(403);
      await b.post(rutaDe(c), undefined, cuerpo).expect(401);
      expect(await contar(c)).toBe(0);
    });

    it('un cliente pausado: 409 y no se crea', async () => {
      const c = await b.cliente(b.asesorA, 'p8', { pausado: true });
      const r = await b.post(rutaDe(c), b.tokens.A, { tipo_correccion_id: await b.tipo('Otro') }).expect(409);
      expect(r.body.message).toBe('El cliente está pausado.');
      expect(await contar(c)).toBe(0);
    });
  });

  describe('PATCH', () => {
    it('CP-105 parcial: cambia solo lo enviado, devuelve la corrección y no toca el tipo ni el cliente; recorta dato_correcto', async () => {
      const c = await b.cliente(b.asesorA, 'u1');
      const x = await crear(c, 'Corrección de Acta de Nacimiento', { observaciones: 'original', tiempo_promedio: '15 días hábiles', dato_actual: 'Juan' });
      const r = await b.patch(rutaDe(c, x.id), b.tokens.A, { observaciones: 'revisada', dato_correcto: '  Juan Pérez  ' }).expect(200);
      expect(r.body).toEqual({ ...x, observaciones: 'revisada', dato_correcto: 'Juan Pérez' });
      expect(await enBase(x.id)).toEqual(r.body);
    });

    it('CP-105 con {} responde 200 y la deja igual', async () => {
      const c = await b.cliente(b.asesorA, 'u2');
      const x = await crear(c, 'Otro', { observaciones: 'sin cambios' });
      expect((await b.patch(rutaDe(c, x.id), b.tokens.A, {}).expect(200)).body).toEqual(x);
    });

    it('CP-106 null borra observaciones y tiempo promedio; el resto queda', async () => {
      const c = await b.cliente(b.asesorA, 'u3');
      const x = await crear(c, 'Corrección de Domicilio', { observaciones: 'a borrar', tiempo_promedio: '1 mes', dato_actual: 'Calle 1' });
      const r = await b.patch(rutaDe(c, x.id), b.tokens.A, { observaciones: null, tiempo_promedio: null }).expect(200);
      expect(r.body).toMatchObject({ observaciones: null, tiempo_promedio: null, dato_actual: 'Calle 1' });
      expect(await enBase(x.id)).toMatchObject({ observaciones: null, tiempo_promedio: null });
    });

    it('CP-107 en un tipo que exige dato_correcto no se puede borrar ni dejar inválido y el registro queda intacto; en uno libre sí', async () => {
      const c = await b.cliente(b.asesorA, 'u4');
      const x = await crear(c, 'Corrección de CURP', { dato_actual: 'ABCD000000HXXXXX00', dato_correcto: CURP, observaciones: 'original' });
      for (const cuerpo of [{ dato_correcto: null }, { dato_correcto: '' }, { dato_correcto: '   ' }, { dato_correcto: 'no-es-una-curp' }]) {
        const r = await b.patch(rutaDe(c, x.id), b.tokens.A, cuerpo);
        expect({ cuerpo, estado: r.status }).toEqual({ cuerpo, estado: 400 });
      }
      expect(await enBase(x.id)).toEqual(x);
      expect((await b.patch(rutaDe(c, x.id), b.tokens.A, { observaciones: 'nueva' }).expect(200)).body).toMatchObject({ dato_correcto: CURP, observaciones: 'nueva' });
      expect((await b.patch(rutaDe(c, x.id), b.tokens.A, { dato_correcto: CURP2 }).expect(200)).body).toMatchObject({ dato_correcto: CURP2 });
      const libre = await crear(c, 'Otro', { dato_correcto: 'algo' });
      expect((await b.patch(rutaDe(c, libre.id), b.tokens.A, { dato_correcto: null }).expect(200)).body).toMatchObject({ dato_correcto: null });
    });

    it('CP-108 400: tipo, cliente, id y campos fuera del contrato, valores que no son texto y JSON roto', async () => {
      const c = await b.cliente(b.asesorA, 'u5');
      const x = await crear(c, 'Otro', { observaciones: 'original' });
      const casos: Array<[string, object | undefined, string?]> = [
        ['tipo_correccion_id', { tipo_correccion_id: await b.tipo('Corrección de CURP') }],
        ['cliente_id', { cliente_id: randomUUID() }],
        ['id', { id: randomUUID() }],
        ['desconocido', { otro: 'x' }],
        ['observaciones numérica', { observaciones: 5 }],
        ['tiempo objeto', { tiempo_promedio: {} }],
        ['dato_actual lista', { dato_actual: ['a'] }],
        ['JSON roto', undefined, '{"observaciones":'],
      ];
      for (const [caso, cuerpo, crudo] of casos) {
        const req = b.patch(rutaDe(c, x.id), b.tokens.A);
        const r = crudo ? await b.patch(rutaDe(c, x.id), b.tokens.A).set('Content-Type', 'application/json').send(crudo) : await req.send(cuerpo);
        expect({ caso, estado: r.status }).toEqual({ caso, estado: 400 });
      }
      expect(await enBase(x.id)).toEqual(x);
    });

    it('CP-109 asesor dueño 200; auxiliar (aun autorizado), administrador y financiero 403; sin token 401; asesor ajeno y cliente inexistente 404; corrección de otro cliente 404', async () => {
      const c = await b.cliente(b.asesorA, 'u6');
      const otro = await b.cliente(b.asesorA, 'u6b');
      await b.autorizar(c, b.auxiliar, true);
      const x = await crear(c, 'Otro', { observaciones: 'original' });
      const ruta = rutaDe(c, x.id);
      await b.patch(ruta, b.tokens.A, { observaciones: 'x' }).expect(200);
      for (const t of [b.tokens.aux, b.tokens.admin, b.tokens.fin]) await b.patch(ruta, t, { observaciones: 'y' }).expect(403);
      await b.patch(ruta, undefined, { observaciones: 'y' }).expect(401);
      await b.patch(ruta, b.tokens.B, { observaciones: 'y' }).expect(404);
      await b.patch(rutaDe(randomUUID(), x.id), b.tokens.A, { observaciones: 'y' }).expect(404);
      await b.patch(rutaDe(otro, x.id), b.tokens.A, { observaciones: 'y' }).expect(404);
      await b.patch(rutaDe(c, randomUUID()), b.tokens.A, { observaciones: 'y' }).expect(404);
      await b.patch(rutaDe(c, 'no-es-uuid'), b.tokens.A, {}).expect(400);
      expect((await enBase(x.id)).observaciones).toBe('x');
    });

    it('un cliente pausado: 409 y no cambia', async () => {
      const c = await b.cliente(b.asesorA, 'u7');
      const x = await crear(c, 'Otro', { observaciones: 'original' });
      await b.prisma.clientes.update({ where: { id: c }, data: { pausado: true } });
      await b.patch(rutaDe(c, x.id), b.tokens.A, { observaciones: 'y' }).expect(409);
      expect((await enBase(x.id)).observaciones).toBe('original');
    });

    it('dos PATCH simultáneos: ambos 200 y la fila queda consistente con uno de los dos', async () => {
      const c = await b.cliente(b.asesorA, 'u8');
      const x = await crear(c, 'Otro');
      const rs = await Promise.all(['a', 'b', 'c', 'd'].map((v) => b.patch(rutaDe(c, x.id), b.tokens.A, { observaciones: v })));
      expect(rs.map((r) => r.status)).toEqual([200, 200, 200, 200]);
      expect(['a', 'b', 'c', 'd']).toContain((await enBase(x.id)).observaciones);
    });
  });

  describe('DELETE', () => {
    it('CP-188 204 sin cuerpo; las demás correcciones se conservan; borrarla otra vez da 404', async () => {
      const c = await b.cliente(b.asesorA, 'd1');
      const a = await crear(c, 'Corrección de Domicilio');
      const o = await crear(c, 'Corrección de Domicilio');
      const r = await b.del(rutaDe(c, a.id), b.tokens.A).expect(204);
      expect(r.text).toBe('');
      expect(await b.prisma.correcciones_cliente.findMany({ where: { cliente_id: c }, select: { id: true } })).toEqual([{ id: o.id }]);
      await b.del(rutaDe(c, a.id), b.tokens.A).expect(404);
    });

    it('CP-189 404 en español si no existe o es de otro cliente (la ajena no se borra); 400 con id inválido', async () => {
      const c = await b.cliente(b.asesorA, 'd2');
      const otro = await b.cliente(b.asesorA, 'd2b');
      const ajena = await crear(otro, 'Corrección de Domicilio');
      const cruzada = await b.del(rutaDe(c, ajena.id), b.tokens.A).expect(404);
      expect(cruzada.body.message).toBe('Corrección no encontrada.');
      expect(await contar(otro)).toBe(1);
      await b.del(rutaDe(c, randomUUID()), b.tokens.A).expect(404);
      await b.del(rutaDe(c, 'no-es-uuid'), b.tokens.A).expect(400);
    });

    it('CP-190 asesor ajeno 404; auxiliar (aun autorizado), administrador y financiero 403; sin token 401; nada se borra; pausado 409', async () => {
      const c = await b.cliente(b.asesorA, 'd3');
      const x = await crear(c, 'Corrección de Domicilio');
      await b.autorizar(c, b.auxiliar, true);
      await b.del(rutaDe(c, x.id), b.tokens.B).expect(404);
      for (const t of [b.tokens.aux, b.tokens.admin, b.tokens.fin]) await b.del(rutaDe(c, x.id), t).expect(403);
      await b.del(rutaDe(c, x.id)).expect(401);
      await b.prisma.clientes.update({ where: { id: c }, data: { pausado: true } });
      await b.del(rutaDe(c, x.id), b.tokens.A).expect(409);
      expect(await contar(c)).toBe(1);
    });

    it('CP-191 una unificación de NSS se borra con su detalle y sus secundarios; otra del mismo cliente no se toca', async () => {
      const c = await b.cliente(b.asesorA, 'd4');
      const montar = async (principal: string, secundario: string) => {
        const x = await crear(c, NSS);
        const d = await b.prisma.unificacion_nss_detalle.create({ data: { correccion_id: x.id, nss_principal_elegido: principal, criterio_seleccion: 'antiguedad', etapa_institucional_actual: 'ingreso_validacion' } });
        await b.prisma.unificacion_nss_secundarios.create({ data: { unificacion_id: d.id, nss: secundario } });
        return { id: x.id, detalle: d.id };
      };
      const borrar = await montar('12345678901', '10987654321');
      const conservar = await montar('22222222222', '33333333333');
      await b.del(rutaDe(c, borrar.id), b.tokens.A).expect(204);
      expect(await b.prisma.correcciones_cliente.count({ where: { id: borrar.id } })).toBe(0);
      expect(await b.prisma.unificacion_nss_detalle.count({ where: { correccion_id: borrar.id } })).toBe(0);
      expect(await b.prisma.unificacion_nss_secundarios.count({ where: { unificacion_id: borrar.detalle } })).toBe(0);
      expect(await b.prisma.correcciones_cliente.count({ where: { id: conservar.id } })).toBe(1);
      expect(await b.prisma.unificacion_nss_detalle.count({ where: { correccion_id: conservar.id } })).toBe(1);
      expect(await b.prisma.unificacion_nss_secundarios.count({ where: { unificacion_id: conservar.detalle } })).toBe(1);
    });

    it('borrar no revierte el expediente: lo que el cliente ya tenía se queda', async () => {
      const c = await b.cliente(b.asesorA, 'd5', { sexo: 'mujer' });
      const x = await crear(c, 'Corrección de Sexo / Género', { dato_correcto: 'hombre' });
      await b.del(rutaDe(c, x.id), b.tokens.A).expect(204);
      expect((await b.prisma.clientes.findUniqueOrThrow({ where: { id: c } })).sexo).toBe('mujer');
    });
  });

  it('CP-110 el PDF del F0 sigue respondiendo 200 y muestra lo modificado', async () => {
    const c = await b.cliente(b.asesorA, 'pdf');
    const x = await crear(c, 'Corrección de Acta de Nacimiento', { observaciones: 'Observación inicial', tiempo_promedio: '15 días hábiles' });
    const ruta = `/clientes/${c}/diagnostico-inicial/pdf`;
    await b.get(ruta, b.tokens.A).expect(200);
    await b.patch(rutaDe(c, x.id), b.tokens.A, { observaciones: 'Observación corregida por el asesor' }).expect(200);
    const r = await b.get(ruta, b.tokens.A).buffer(true).parse((res, cb) => {
      const partes: Buffer[] = [];
      res.on('data', (p: Buffer) => partes.push(p));
      res.on('end', () => cb(null, Buffer.concat(partes)));
    }).expect(200);
    const texto = (await textoDePdf(r.body as Buffer)).replace(/\s+/g, ' ');
    expect(texto).toContain('Observación corregida por el asesor');
    expect(texto).not.toContain('Observación inicial');
  });

  it('CP-111 ninguna entrada responde 500: cuerpos crudos raros, textos enormes, NUL (400) e ids raros', async () => {
    const c = await b.cliente(b.asesorA, 'c111');
    const x = await crear(c, 'Otro');
    const resultados: Array<[string, number]> = [];
    for (const crudo of ['', '{', 'null', '[]', '"texto"', '123']) {
      const r = await b.patch(rutaDe(c, x.id), b.tokens.A).set('Content-Type', 'application/json').send(crudo);
      resultados.push([`PATCH crudo ${crudo}`, r.status]);
      const p = await b.post(rutaDe(c), b.tokens.A).set('Content-Type', 'application/json').send(crudo);
      resultados.push([`POST crudo ${crudo}`, p.status]);
    }
    const NUL = String.fromCharCode(0);
    for (const cuerpo of [{ observaciones: 'x'.repeat(200_000) }, { dato_correcto: 'ñ'.repeat(5000) }, { observaciones: NUL }, { dato_actual: null, dato_correcto: null, tiempo_promedio: null, observaciones: null }]) {
      resultados.push([`PATCH ${JSON.stringify(cuerpo).slice(0, 20)}`, (await b.patch(rutaDe(c, x.id), b.tokens.A, cuerpo)).status]);
    }
    expect((await b.patch(rutaDe(c, x.id), b.tokens.A, { observaciones: NUL })).status).toBe(400);
    const tipo = await b.tipo('Otro');
    expect((await b.post(rutaDe(c), b.tokens.A, { tipo_correccion_id: tipo, observaciones: `a${NUL}b` })).status).toBe(400);
    for (const id of ['no-es-uuid', randomUUID(), '0', '%00']) {
      resultados.push([`PATCH ${id}`, (await b.patch(rutaDe(c, id), b.tokens.A, {})).status]);
      resultados.push([`DELETE ${id}`, (await b.del(rutaDe(c, id), b.tokens.A)).status]);
    }
    for (const [caso, estado] of resultados) expect({ caso, quinientos: estado >= 500 }).toEqual({ caso, quinientos: false });
  });
});
