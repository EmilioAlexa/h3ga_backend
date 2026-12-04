import { randomUUID } from 'node:crypto';
import { BaseTramites, iniciarBase } from './tramites-base';

// Unificación de NSS (F3) con las rutas de Isaac contra PostgreSQL de pruebas real. Portadas de CP-32 y CP-33 (formato, principal
// y secundarios), el PUT idempotente, las altas simultáneas, y CP-179 a CP-182 (lecturas), más: solo el asesor (auxiliar,
// administrador y financiero 403), cliente ajeno 404, pausados (se leen, no se escriben) y que no se toque el expediente.
// Crea sus datos y los borra.
jest.setTimeout(180_000);

const NSS = 'Unificación de NSS (Duplicidad / Multiplicidad)';
const PRINCIPAL = '12345678901';
const detalle = { nss_principal_elegido: PRINCIPAL, criterio_seleccion: 'antiguedad', etapa_institucional_actual: 'ingreso_validacion' };

describe('Trámites: unificación de NSS con PostgreSQL de pruebas', () => {
  let b: BaseTramites;
  const base = (c: string, x: string) => `/clientes/${c}/correcciones/${x}/unificacion-nss`;
  // Cliente con una corrección de unificación de NSS.
  const conUnificacion = async (sufijo: string, extra: Record<string, unknown> = {}) => {
    const c = await b.cliente(b.asesorA, sufijo, extra);
    return { c, x: await b.corregir(c, NSS) };
  };

  beforeAll(async () => {
    b = await iniciarBase('NSS');
  }, 90_000);
  afterAll(async () => {
    if (b) await b.limpiar();
  }, 180_000);

  describe('detalle (GET y PUT)', () => {
    it('CP-179/CP-32 PUT crea el detalle y GET lo devuelve con principal, criterio y etapa', async () => {
      const { c, x } = await conUnificacion('d1');
      const put = await b.put(base(c, x), b.tokens.A, detalle).expect(200);
      expect(put.body).toEqual({ id: expect.any(String), correccion_id: x, ...detalle });
      expect((await b.get(base(c, x), b.tokens.A).expect(200)).body).toEqual(put.body);
    });

    it('CP-32 el principal exige 11 dígitos y criterio y etapa válidos (400 y no se guarda); los cuatro criterios y las cuatro etapas valen', async () => {
      const { c, x } = await conUnificacion('d2');
      for (const mal of [{ nss_principal_elegido: '1234567890' }, { nss_principal_elegido: '123456789012' }, { nss_principal_elegido: 'abcdefghijk' }, { criterio_seleccion: 'otro' }, { etapa_institucional_actual: 'otra' }]) {
        await b.put(base(c, x), b.tokens.A, { ...detalle, ...mal }).expect(400);
      }
      await b.put(base(c, x), b.tokens.A, {}).expect(400);
      await b.put(base(c, x), b.tokens.A, { ...detalle, correccion_id: randomUUID() }).expect(400);
      expect(await b.prisma.unificacion_nss_detalle.count({ where: { correccion_id: x } })).toBe(0);
      for (const criterio of ['vinculo_curp', 'antiguedad', 'credito_infonavit', 'estatus_pension']) await b.put(base(c, x), b.tokens.A, { ...detalle, criterio_seleccion: criterio }).expect(200);
      for (const etapa of ['ingreso_validacion', 'dictaminacion_imss', 'migracion_historial', 'notificacion_consar_infonavit']) await b.put(base(c, x), b.tokens.A, { ...detalle, etapa_institucional_actual: etapa }).expect(200);
    });

    it('el PUT es idempotente (un solo detalle por corrección) y reemplaza los valores', async () => {
      const { c, x } = await conUnificacion('d3');
      const a = (await b.put(base(c, x), b.tokens.A, detalle).expect(200)).body;
      const otro = (await b.put(base(c, x), b.tokens.A, { nss_principal_elegido: '22222222222', criterio_seleccion: 'estatus_pension', etapa_institucional_actual: 'migracion_historial' }).expect(200)).body;
      expect(otro.id).toBe(a.id);
      expect(otro).toMatchObject({ nss_principal_elegido: '22222222222', criterio_seleccion: 'estatus_pension', etapa_institucional_actual: 'migracion_historial' });
      expect(await b.prisma.unificacion_nss_detalle.count({ where: { correccion_id: x } })).toBe(1);
    });

    it('dos PUT simultáneos dejan un solo detalle', async () => {
      const { c, x } = await conUnificacion('d4');
      const rs = await Promise.all(['11111111111', '22222222222', '33333333333', '44444444444'].map((n) => b.put(base(c, x), b.tokens.A, { ...detalle, nss_principal_elegido: n })));
      expect(rs.map((r) => r.status)).toEqual([200, 200, 200, 200]);
      expect(await b.prisma.unificacion_nss_detalle.count({ where: { correccion_id: x } })).toBe(1);
    });

    it('solo aplica a correcciones de unificación de NSS: con otro tipo, 400 y no se crea', async () => {
      const c = await b.cliente(b.asesorA, 'd5');
      const otra = await b.corregir(c, 'Otro');
      await b.put(base(c, otra), b.tokens.A, detalle).expect(400);
      expect(await b.prisma.unificacion_nss_detalle.count({ where: { correccion_id: otra } })).toBe(0);
    });

    it('el nuevo principal no puede ser uno de los secundarios ya registrados (400); uno distinto sí', async () => {
      const { c, x } = await conUnificacion('d6');
      await b.put(base(c, x), b.tokens.A, detalle).expect(200);
      await b.post(`${base(c, x)}/secundarios`, b.tokens.A, { nss: '10987654321' }).expect(201);
      await b.put(base(c, x), b.tokens.A, { ...detalle, nss_principal_elegido: '10987654321' }).expect(400);
      expect((await b.get(base(c, x), b.tokens.A).expect(200)).body.nss_principal_elegido).toBe(PRINCIPAL);
      await b.put(base(c, x), b.tokens.A, { ...detalle, nss_principal_elegido: '55555555555' }).expect(200);
    });

    it('CP-180 GET: sin detalle, corrección inexistente, de otro cliente o id inválido: 404 (400 si el id no es uuid)', async () => {
      const { c, x } = await conUnificacion('d7');
      const otro = await b.cliente(b.asesorA, 'd7b');
      await b.get(base(c, x), b.tokens.A).expect(404);
      await b.get(base(c, randomUUID()), b.tokens.A).expect(404);
      await b.get(base(otro, x), b.tokens.A).expect(404);
      await b.put(base(otro, x), b.tokens.A, detalle).expect(404);
      await b.get(base(c, 'no-es-uuid'), b.tokens.A).expect(400);
      expect(await b.prisma.unificacion_nss_detalle.count({ where: { correccion_id: x } })).toBe(0);
    });
  });

  describe('secundarios (GET y POST)', () => {
    it('CP-181 lista vacía sin detalle o sin secundarios; después, ordenada por nss con id y observaciones', async () => {
      const { c, x } = await conUnificacion('s1');
      expect((await b.get(`${base(c, x)}/secundarios`, b.tokens.A).expect(200)).body).toEqual([]);
      await b.put(base(c, x), b.tokens.A, detalle).expect(200);
      expect((await b.get(`${base(c, x)}/secundarios`, b.tokens.A).expect(200)).body).toEqual([]);
      const a = (await b.post(`${base(c, x)}/secundarios`, b.tokens.A, { nss: '30000000003', observaciones: 'tercero' }).expect(201)).body;
      await b.post(`${base(c, x)}/secundarios`, b.tokens.A, { nss: '10000000001' }).expect(201);
      expect(a).toEqual({ id: expect.any(String), unificacion_id: expect.any(String), nss: '30000000003', observaciones: 'tercero' });
      const lista = (await b.get(`${base(c, x)}/secundarios`, b.tokens.A).expect(200)).body as Array<{ nss: string; observaciones: string | null }>;
      expect(lista.map((s) => s.nss)).toEqual(['10000000001', '30000000003']);
      expect(lista[0].observaciones).toBeNull();
    });

    it('los secundarios son solo los de ESA corrección (otra unificación del mismo cliente no se mezcla)', async () => {
      const c = await b.cliente(b.asesorA, 's2');
      const x1 = await b.corregir(c, NSS);
      const x2 = await b.corregir(c, NSS);
      for (const [x, n] of [[x1, '10000000001'], [x2, '20000000002']]) {
        await b.put(base(c, x), b.tokens.A, detalle).expect(200);
        await b.post(`${base(c, x)}/secundarios`, b.tokens.A, { nss: n }).expect(201);
      }
      expect(((await b.get(`${base(c, x1)}/secundarios`, b.tokens.A)).body as Array<{ nss: string }>).map((s) => s.nss)).toEqual(['10000000001']);
      expect(((await b.get(`${base(c, x2)}/secundarios`, b.tokens.A)).body as Array<{ nss: string }>).map((s) => s.nss)).toEqual(['20000000002']);
    });

    it('CP-33 un secundario igual al principal responde 400; uno repetido, 409; sin detalle, 409; formato inválido, 400', async () => {
      const { c, x } = await conUnificacion('s3');
      await b.post(`${base(c, x)}/secundarios`, b.tokens.A, { nss: '10987654321' }).expect(409);
      await b.put(base(c, x), b.tokens.A, detalle).expect(200);
      await b.post(`${base(c, x)}/secundarios`, b.tokens.A, { nss: PRINCIPAL }).expect(400);
      await b.post(`${base(c, x)}/secundarios`, b.tokens.A, { nss: '10987654321' }).expect(201);
      const repetido = await b.post(`${base(c, x)}/secundarios`, b.tokens.A, { nss: '10987654321' }).expect(409);
      expect(repetido.body.message).toBe('Ese NSS secundario ya está registrado.');
      for (const mal of [{ nss: '123' }, { nss: 'abcdefghijk' }, {}, { nss: '10987654322', observaciones: 5 }, { nss: '10987654322', unificacion_id: randomUUID() }]) {
        await b.post(`${base(c, x)}/secundarios`, b.tokens.A, mal).expect(400);
      }
      expect(await b.prisma.unificacion_nss_secundarios.count({ where: { unificacion_nss_detalle: { correccion_id: x } } })).toBe(1);
    });

    it('altas simultáneas del mismo secundario dejan una sola fila (una 201 y el resto 409)', async () => {
      const { c, x } = await conUnificacion('s4');
      await b.put(base(c, x), b.tokens.A, detalle).expect(200);
      const rs = await Promise.all(Array.from({ length: 5 }, () => b.post(`${base(c, x)}/secundarios`, b.tokens.A, { nss: '10987654321' })));
      expect(rs.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
      expect(await b.prisma.unificacion_nss_secundarios.count({ where: { unificacion_nss_detalle: { correccion_id: x } } })).toBe(1);
    });

    it('CP-182 corrección de otro cliente o inexistente: 404; observaciones con NUL: 400', async () => {
      const { c, x } = await conUnificacion('s5');
      const otro = await b.cliente(b.asesorA, 's5b');
      await b.put(base(c, x), b.tokens.A, detalle).expect(200);
      await b.get(`${base(otro, x)}/secundarios`, b.tokens.A).expect(404);
      await b.post(`${base(otro, x)}/secundarios`, b.tokens.A, { nss: '10987654321' }).expect(404);
      await b.get(`${base(c, randomUUID())}/secundarios`, b.tokens.A).expect(404);
      await b.post(`${base(c, x)}/secundarios`, b.tokens.A, { nss: '10987654321', observaciones: `a${String.fromCharCode(0)}b` }).expect(400);
    });
  });

  describe('alcance', () => {
    it('CP-35/CP-182 asesor ajeno 404; auxiliar (aun autorizado), administrador y financiero 403; sin token 401; nada cambia', async () => {
      const { c, x } = await conUnificacion('a1');
      await b.autorizar(c, b.auxiliar, true);
      await b.put(base(c, x), b.tokens.A, detalle).expect(200);
      const rutas: Array<[string, string, object?]> = [
        ['get', base(c, x)],
        ['put', base(c, x), { ...detalle, nss_principal_elegido: '99999999999' }],
        ['get', `${base(c, x)}/secundarios`],
        ['post', `${base(c, x)}/secundarios`, { nss: '10987654321' }],
      ];
      for (const [metodo, ruta, cuerpo] of rutas) {
        const llamar = (t?: string) => (b as unknown as Record<string, (r: string, t?: string, c?: object) => Promise<{ status: number }>>)[metodo](ruta, t, cuerpo);
        expect({ metodo, ruta, ajeno: (await llamar(b.tokens.B)).status }).toEqual({ metodo, ruta, ajeno: 404 });
        for (const t of [b.tokens.aux, b.tokens.admin, b.tokens.fin]) expect({ metodo, ruta, estado: (await llamar(t)).status }).toEqual({ metodo, ruta, estado: 403 });
        expect({ metodo, ruta, sinToken: (await llamar()).status }).toEqual({ metodo, ruta, sinToken: 401 });
      }
      expect((await b.get(base(c, x), b.tokens.A)).body.nss_principal_elegido).toBe(PRINCIPAL);
      expect(await b.prisma.unificacion_nss_secundarios.count({ where: { unificacion_nss_detalle: { correccion_id: x } } })).toBe(0);
    });

    it('un cliente pausado se lee (detalle y secundarios) pero no se escribe: 409', async () => {
      const { c, x } = await conUnificacion('a2');
      await b.put(base(c, x), b.tokens.A, detalle).expect(200);
      await b.post(`${base(c, x)}/secundarios`, b.tokens.A, { nss: '10987654321' }).expect(201);
      await b.prisma.clientes.update({ where: { id: c }, data: { pausado: true } });
      await b.get(base(c, x), b.tokens.A).expect(200);
      expect(((await b.get(`${base(c, x)}/secundarios`, b.tokens.A).expect(200)).body as unknown[]).length).toBe(1);
      await b.put(base(c, x), b.tokens.A, { ...detalle, nss_principal_elegido: '99999999999' }).expect(409);
      await b.post(`${base(c, x)}/secundarios`, b.tokens.A, { nss: '10987654322' }).expect(409);
      expect((await b.get(base(c, x), b.tokens.A)).body.nss_principal_elegido).toBe(PRINCIPAL);
    });

    it('la unificación no toca el expediente (clientes) ni la corrección', async () => {
      const { c, x } = await conUnificacion('a3', { nss: '00000000000', curp: null });
      const antes = [await b.prisma.clientes.findUniqueOrThrow({ where: { id: c } }), await b.prisma.correcciones_cliente.findUniqueOrThrow({ where: { id: x } })];
      await b.put(base(c, x), b.tokens.A, detalle).expect(200);
      await b.post(`${base(c, x)}/secundarios`, b.tokens.A, { nss: '10987654321' }).expect(201);
      expect([await b.prisma.clientes.findUniqueOrThrow({ where: { id: c } }), await b.prisma.correcciones_cliente.findUniqueOrThrow({ where: { id: x } })]).toEqual(antes);
    });

    it('ninguna entrada responde 500: cuerpos crudos raros e ids raros', async () => {
      const { c, x } = await conUnificacion('a4');
      await b.put(base(c, x), b.tokens.A, detalle).expect(200);
      const estados: Array<[string, number]> = [];
      for (const crudo of ['', '{', 'null', '[]', '"texto"', '123']) {
        estados.push([`PUT ${crudo}`, (await b.put(base(c, x), b.tokens.A).set('Content-Type', 'application/json').send(crudo)).status]);
        estados.push([`POST ${crudo}`, (await b.post(`${base(c, x)}/secundarios`, b.tokens.A).set('Content-Type', 'application/json').send(crudo)).status]);
      }
      for (const id of ['no-es-uuid', randomUUID(), '0', '%00']) {
        estados.push([`GET ${id}`, (await b.get(base(c, id), b.tokens.A)).status]);
        estados.push([`PUT ${id}`, (await b.put(base(c, id), b.tokens.A, detalle)).status]);
        estados.push([`POST ${id}`, (await b.post(`${base(c, id)}/secundarios`, b.tokens.A, { nss: '10987654321' })).status]);
      }
      for (const [caso, estado] of estados) expect({ caso, quinientos: estado >= 500 }).toEqual({ caso, quinientos: false });
    });
  });
});
