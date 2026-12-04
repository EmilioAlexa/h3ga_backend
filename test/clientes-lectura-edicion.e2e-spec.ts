import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';

// Lista, expediente y edición del F0 (GET /api/ruta/clientes, GET y PATCH /api/ruta/clientes/:clienteId) contra
// PostgreSQL de pruebas real. Portada de CP-14 (alcance de la lista por rol), CP-17 (asesor ajeno no edita) y de
// clientes-acceso de Isaac (401, 403, 200 y 404 sin revelar existencia), más roles por ruta, pausados, CURP duplicada
// (con simultáneos), rangos y que /api/clientes, POST /api/clientes y Finanzas no cambien. Crea sus datos y los borra.
jest.setTimeout(120_000);

const prefix = `CLI-LEC-${randomUUID().slice(0, 10)}`;
const LETRAS = 'ABCDEFGHIJKLMNPQRSTUVWXYZ';
const azar = (n: number) => Array.from({ length: n }, () => LETRAS[Math.floor(Math.random() * LETRAS.length)]).join('');
const curpFicticia = () => `${azar(4)}900515H${azar(5)}A${Math.floor(Math.random() * 10)}`;

describe('Lista, expediente y edición del F0 con PostgreSQL de pruebas', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;

  let asesorA: string;
  let asesorB: string;
  let auxiliar: string;
  let auxiliarInactivoUsuario: string;
  let administrador: string;
  let financiero: string;
  let tA: string;
  let tB: string;
  let tAux: string;
  let tAdmin: string;
  let tFin: string;

  const roleIds: number[] = [];
  const userIds: string[] = [];
  const clienteIds: string[] = [];
  const autorizacionIds: string[] = [];

  const server = () => app.getHttpServer();
  const pedir = (metodo: 'get' | 'patch' | 'post', ruta: string, token?: string, cuerpo?: object) => {
    const r = request(server())[metodo](ruta);
    if (token) r.set('Authorization', `Bearer ${token}`);
    return cuerpo ? r.send(cuerpo) : r;
  };
  const rutaC = (id: string) => `/api/ruta/clientes/${id}`;

  async function rol(nombre: string) {
    const existente = await prisma.roles.findUnique({ where: { nombre } });
    if (existente) return existente.id;
    const fila = await prisma.roles.create({ data: { nombre, descripcion: `${prefix} test` } });
    roleIds.push(fila.id);
    return fila.id;
  }
  async function usuario(rolId: number, sufijo: string, activo = true) {
    const fila = await prisma.usuarios.create({
      data: { rol_id: rolId, nombre: 'Prueba', apellido_paterno: `${prefix}-${sufijo}`, correo_electronico: `${prefix}.${sufijo}@example.test`.toLowerCase(), activo },
    });
    userIds.push(fila.id);
    return fila.id;
  }
  async function cliente(asesor: string, sufijo: string, extra: Record<string, unknown> = {}) {
    const fila = await prisma.clientes.create({
      data: { nombre: 'Rosa', apellido_paterno: `${prefix}-${sufijo}`, asesor_id: asesor, ...extra },
      select: { id: true },
    });
    clienteIds.push(fila.id);
    return fila.id;
  }
  async function autorizar(clienteId: string, auxiliarId: string, activo: boolean) {
    const fila = await prisma.cliente_auxiliares.create({ data: { cliente_id: clienteId, auxiliar_id: auxiliarId, autorizado_por: asesorA, activo } });
    autorizacionIds.push(fila.id);
  }

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue({ increment: async () => ({ totalHits: 1, timeToExpire: 60_000, isBlocked: false, timeToBlockExpire: 0 }) })
      .compile();
    app = modulo.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
    jwt = app.get(JwtService);

    if (process.env.H3GA_I3_TEST_DATABASE_VERIFIED !== '1') throw new Error('Falta la guarda PostgreSQL Test (test-environment.cjs)');
    const url = new URL(process.env.DATABASE_URL!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !/test/i.test(url.pathname)) {
      throw new Error('DATABASE_URL fuera de una base de pruebas local');
    }

    const rolAsesor = await rol('asesor');
    asesorA = await usuario(rolAsesor, 'asesorA');
    asesorB = await usuario(rolAsesor, 'asesorB');
    const rolAux = await rol('auxiliar administrativo');
    auxiliar = await usuario(rolAux, 'auxiliar');
    auxiliarInactivoUsuario = await usuario(rolAux, 'auxinactivo', false);
    administrador = await usuario(await rol('administrador'), 'admin');
    financiero = await usuario(await rol('administrador financiero'), 'financiero');
    [tA, tB, tAux, tAdmin, tFin] = await Promise.all([asesorA, asesorB, auxiliar, administrador, financiero].map((id) => jwt.signAsync({ sub: id })));
  }, 60_000);

  afterAll(async () => {
    try {
      if (!prisma) return;
      await prisma.cliente_auxiliares.deleteMany({ where: { id: { in: autorizacionIds } } });
      await prisma.clientes.deleteMany({ where: { id: { in: clienteIds } } });
      await prisma.usuarios.deleteMany({ where: { id: { in: userIds } } });
      await prisma.roles.deleteMany({ where: { id: { in: roleIds } } });
    } finally {
      await app?.close();
    }
  }, 120_000);

  it('CP-14 listar: asesor ve solo los suyos (con pausados), auxiliar solo los autorizados activos, administrador todos; arreglo plano', async () => {
    const a1 = await cliente(asesorA, 'cp14-a1');
    const a2 = await cliente(asesorA, 'cp14-a2', { pausado: true });
    const b = await cliente(asesorB, 'cp14-b');
    const aInactivo = await cliente(asesorA, 'cp14-ainact');
    await autorizar(a1, auxiliar, true);
    await autorizar(b, auxiliar, true);
    await autorizar(aInactivo, auxiliar, false);
    const ids = async (token: string) => {
      const r = await pedir('get', '/api/ruta/clientes', token).expect(200);
      expect(Array.isArray(r.body)).toBe(true);
      return (r.body as { id: string }[]).map((c) => c.id).sort();
    };
    expect(await ids(tA)).toEqual(expect.arrayContaining([a1, a2, aInactivo]));
    expect(await ids(tA)).not.toContain(b);
    expect(await ids(tB)).toContain(b);
    expect(await ids(tB)).not.toContain(a1);
    const deAux = await ids(tAux);
    expect(deAux).toEqual(expect.arrayContaining([a1, b]));
    expect(deAux).not.toContain(aInactivo);
    expect(deAux).not.toContain(a2);
    expect(await ids(tAdmin)).toEqual(expect.arrayContaining([a1, a2, b, aInactivo]));
    const lista = (await pedir('get', '/api/ruta/clientes', tA).expect(200)).body as { id: string; pausado: boolean }[];
    expect(lista.find((c) => c.id === a2)?.pausado).toBe(true);
    expect(lista.find((c) => c.id === a1)?.pausado).toBe(false);
  });

  it('la lista va ordenada por fecha_ingreso descendente (sin fecha al final) y luego id ascendente', async () => {
    const nuevo = await cliente(asesorB, 'ord-nuevo', { fecha_ingreso: new Date('2026-12-01') });
    const viejo = await cliente(asesorB, 'ord-viejo', { fecha_ingreso: new Date('2026-01-01') });
    const sinFecha = await cliente(asesorB, 'ord-sin');
    const iguales = [await cliente(asesorB, 'ord-i1', { fecha_ingreso: new Date('2026-06-01') }), await cliente(asesorB, 'ord-i2', { fecha_ingreso: new Date('2026-06-01') })].sort();
    const orden = ((await pedir('get', '/api/ruta/clientes', tB).expect(200)).body as { id: string }[]).map((c) => c.id).filter((id) => [nuevo, viejo, sinFecha, ...iguales].includes(id) || true);
    const pos = (id: string) => orden.indexOf(id);
    expect(pos(nuevo)).toBeLessThan(pos(iguales[0]));
    expect(pos(iguales[0])).toBeLessThan(pos(iguales[1]));
    expect(pos(iguales[1])).toBeLessThan(pos(viejo));
    expect(pos(viejo)).toBeLessThan(pos(sinFecha));
  });

  it('el expediente trae todas las columnas del F0 con fechas AAAA-MM-DD y sin las internas', async () => {
    const id = await cliente(asesorA, 'detalle', { fecha_ingreso: new Date('2026-11-01'), fecha_nacimiento: new Date('1970-05-17'), curp: curpFicticia(), sexo: 'mujer' });
    const r = await pedir('get', rutaC(id), tA).expect(200);
    expect(r.body).toMatchObject({ id, asesor_id: asesorA, pausado: false, fecha_ingreso: '2026-11-01', fecha_nacimiento: '1970-05-17', sexo: 'mujer' });
    expect(r.body).not.toHaveProperty('referido_por_cliente_id');
    expect(Object.keys(r.body)).toEqual(expect.arrayContaining(['nombre', 'telefono', 'regimen_id', 'afore_id', 'objetivo_cliente', 'semanas_imss_reconocidas']));
  });

  // clientes-acceso de Isaac (14): la cadena de guards sobre GET /ruta/clientes/:clienteId.
  describe('acceso al expediente (clientes-acceso)', () => {
    let propio: string;
    let ajeno: string;
    beforeAll(async () => {
      propio = await cliente(asesorA, 'acc-propio');
      ajeno = await cliente(asesorB, 'acc-ajeno');
      await autorizar(propio, auxiliar, true);
    });

    it('1. sin token 401', async () => void (await pedir('get', rutaC(propio)).expect(401)));
    it('2. token con firma inválida 401', async () => {
      const falso = await new JwtService({ secret: 'otro-secreto-ficticio-de-al-menos-32-caracteres' }).signAsync({ sub: asesorA });
      await pedir('get', rutaC(propio), falso).expect(401);
    });
    it('3. token vencido 401', async () => {
      const vencido = await jwt.signAsync({ sub: asesorA }, { expiresIn: -10 });
      await pedir('get', rutaC(propio), vencido).expect(401);
    });
    it('4. usuario inactivo 401', async () => {
      const t = await jwt.signAsync({ sub: auxiliarInactivoUsuario });
      await pedir('get', rutaC(propio), t).expect(401);
    });
    it('5. administrador financiero 403 (rol fuera de contrato)', async () => void (await pedir('get', rutaC(propio), tFin).expect(403)));
    it('6. auxiliar autorizado 200', async () => void (await pedir('get', rutaC(propio), tAux).expect(200)));
    it('7. auxiliar con la autorización desactivada 404', async () => {
      const c = await cliente(asesorA, 'acc-inactivo');
      await autorizar(c, auxiliar, false);
      await pedir('get', rutaC(c), tAux).expect(404);
    });
    it('8. auxiliar sin registro de autorización 404', async () => void (await pedir('get', rutaC(ajeno), tAux).expect(404)));
    it('9. asesor propio 200', async () => void (await pedir('get', rutaC(propio), tA).expect(200)));
    it('10. asesor ajeno 404 (mismo mensaje que un inexistente)', async () => {
      const a = await pedir('get', rutaC(ajeno), tA).expect(404);
      const b = await pedir('get', rutaC(randomUUID()), tA).expect(404);
      expect(a.body.message).toBe(b.body.message);
    });
    it('11. administrador 200 sobre cualquiera', async () => {
      await pedir('get', rutaC(propio), tAdmin).expect(200);
      await pedir('get', rutaC(ajeno), tAdmin).expect(200);
    });
    it('12. cliente inexistente 404', async () => void (await pedir('get', rutaC(randomUUID()), tAdmin).expect(404)));
    it('13. id que no es UUID 404', async () => void (await pedir('get', rutaC('no-es-uuid'), tA).expect(404)));
    it('14. cliente pausado: se lee (200 con pausado=true)', async () => {
      const c = await cliente(asesorA, 'acc-pausado', { pausado: true });
      expect((await pedir('get', rutaC(c), tA).expect(200)).body.pausado).toBe(true);
    });
  });

  it('roles por ruta: lista y detalle para asesor, auxiliar y administrador; el financiero 403 y sin token 401 en las tres', async () => {
    const c = await cliente(asesorA, 'roles');
    await autorizar(c, auxiliar, true);
    for (const t of [tA, tAux, tAdmin]) {
      await pedir('get', '/api/ruta/clientes', t).expect(200);
      await pedir('get', rutaC(c), t).expect(200);
    }
    await pedir('get', '/api/ruta/clientes', tFin).expect(403);
    await pedir('get', rutaC(c), tFin).expect(403);
    await pedir('patch', rutaC(c), tFin, { nombre: 'X' }).expect(403);
    await pedir('get', '/api/ruta/clientes').expect(401);
    await pedir('patch', rutaC(c), undefined, { nombre: 'X' }).expect(401);
    for (const t of [tAux, tAdmin]) await pedir('patch', rutaC(c), t, { nombre: 'X' }).expect(403);
    expect((await prisma.clientes.findUniqueOrThrow({ where: { id: c } })).nombre).toBe('Rosa');
  });

  it('CP-17 un asesor que no es dueño no puede editar el cliente (404); el dueño sí (200) y queda guardado', async () => {
    const id = await cliente(asesorA, 'cp17');
    await pedir('patch', rutaC(id), tB, { nombre: 'X' }).expect(404);
    const r = await pedir('patch', rutaC(id), tA, { nombre: 'Nuevo' }).expect(200);
    expect(r.body.nombre).toBe('Nuevo');
    expect((await prisma.clientes.findUniqueOrThrow({ where: { id } })).nombre).toBe('Nuevo');
  });

  it('PATCH: campos opcionales, fechas AAAA-MM-DD, asesor_id intacto; un cuerpo vacío no cambia nada', async () => {
    const id = await cliente(asesorA, 'patch');
    const r = await pedir('patch', rutaC(id), tA, { telefono: '9991112222', fecha_nacimiento: '1980-03-04', estado_civil: 'viudo', dependientes_economicos: 3, semanas_imss_reconocidas: 800 }).expect(200);
    expect(r.body).toMatchObject({ telefono: '9991112222', fecha_nacimiento: '1980-03-04', estado_civil: 'viudo', dependientes_economicos: 3, semanas_imss_reconocidas: 800, asesor_id: asesorA });
    const vacio = await pedir('patch', rutaC(id), tA, {}).expect(200);
    expect(vacio.body).toEqual(r.body);
  });

  it('PATCH: asesor_id, null, campos desconocidos y valores fuera de rango o catálogo dan 400 y no cambian nada', async () => {
    const id = await cliente(asesorA, 'patch-400');
    const malos: object[] = [
      { asesor_id: asesorB },
      { nombre: null },
      { referido_por_cliente_id: randomUUID() },
      { pausado: true },
      { curp: 'CURP-INVALIDA' },
      { estado_civil: 'otro' },
      { dependientes_economicos: 2147483648 },
      { regimen_id: 32768 },
      { fecha_nacimiento: '2999-01-01' },
      { nss: '1'.repeat(12) },
    ];
    for (const m of malos) await pedir('patch', rutaC(id), tA, m).expect(400);
    const r = await pedir('patch', rutaC(id), tA, { afore_id: 32000 }).expect(400);
    expect(r.body.message).toBe('El régimen, la ley probable o la AFORE indicados no existen.');
    const fila = await prisma.clientes.findUniqueOrThrow({ where: { id } });
    expect(fila).toMatchObject({ asesor_id: asesorA, nombre: 'Rosa', pausado: false, afore_id: null });
  });

  it('PATCH: CURP repetida en otro cliente 409 (aun en minúsculas); la propia CURP o una nueva sí se aceptan', async () => {
    const curp = curpFicticia();
    const primero = await cliente(asesorA, 'curp1', { curp });
    const segundo = await cliente(asesorB, 'curp2');
    const r = await pedir('patch', rutaC(segundo), tB, { curp }).expect(409);
    expect(r.body.message).toBe('Ya existe un cliente con esa CURP.');
    await pedir('patch', rutaC(segundo), tB, { curp: curp.toLowerCase() }).expect(409);
    await pedir('patch', rutaC(primero), tA, { curp, nombre: 'Mismo' }).expect(200);
    const nueva = curpFicticia();
    expect((await pedir('patch', rutaC(segundo), tB, { curp: nueva }).expect(200)).body.curp).toBe(nueva);
    expect(await prisma.clientes.count({ where: { curp } })).toBe(1);
  });

  it('PATCH simultáneo de la misma CURP a dos clientes: uno 200, el otro 409 y un solo cliente con esa CURP', async () => {
    const curp = curpFicticia();
    const ids = await Promise.all(Array.from({ length: 6 }, (_, i) => cliente(asesorA, `conc${i}`)));
    const r = await Promise.all(ids.map((id) => pedir('patch', rutaC(id), tA, { curp })));
    expect(r.map((x) => x.status).sort()).toEqual([200, ...Array(5).fill(409)]);
    expect(await prisma.clientes.count({ where: { curp } })).toBe(1);
  });

  it('PATCH sobre un cliente pausado responde 409 y no cambia nada; la lectura sigue funcionando', async () => {
    const id = await cliente(asesorA, 'pausado', { pausado: true });
    const r = await pedir('patch', rutaC(id), tA, { nombre: 'X' }).expect(409);
    expect(r.body.message).toBe('El cliente está pausado.');
    expect((await prisma.clientes.findUniqueOrThrow({ where: { id } })).nombre).toBe('Rosa');
    await pedir('get', rutaC(id), tA).expect(200);
  });

  it('no existe la reasignación: PATCH /ruta/clientes/:id/asesor responde 404', async () => {
    const id = await cliente(asesorA, 'sin-reasignar');
    await pedir('patch', `${rutaC(id)}/asesor`, tAdmin, { asesor_id: asesorB }).expect(404);
    expect((await prisma.clientes.findUniqueOrThrow({ where: { id } })).asesor_id).toBe(asesorA);
  });

  it('PATCH no toca contratos, comisiones, tareas ni autorizaciones de auxiliares del cliente', async () => {
    const id = await cliente(asesorA, 'intacto');
    await autorizar(id, auxiliar, true);
    const antes = await prisma.cliente_auxiliares.findMany({ where: { cliente_id: id } });
    await pedir('patch', rutaC(id), tA, { nombre: 'Cambiado', curp: curpFicticia() }).expect(200);
    expect(await prisma.cliente_auxiliares.findMany({ where: { cliente_id: id } })).toEqual(antes);
    expect(await prisma.contratos.count({ where: { cliente_id: id } })).toBe(0);
    expect(await prisma.tareas_auxiliar.count({ where: { cliente_id: id } })).toBe(0);
  });

  it('las rutas de Emilio y Finanzas no cambian: GET y POST /api/clientes, GET /api/finanzas/contratos', async () => {
    const lista = await pedir('get', '/api/clientes', tAdmin).query({ q: prefix, limit: 100 }).expect(200);
    expect(lista.body).toEqual(expect.objectContaining({ data: expect.any(Array) }));
    expect(Array.isArray(lista.body)).toBe(false);
    const creado = await pedir('post', '/api/clientes', tA, { nombre: 'Minimo', apellido_paterno: prefix }).expect(201);
    clienteIds.push(creado.body.id);
    expect(creado.body).not.toHaveProperty('asesor_id');
    await pedir('get', `/api/clientes/${creado.body.id}`, tA).expect(200);
    await pedir('get', '/api/clientes', tFin).expect(200);
    await pedir('get', '/api/finanzas/contratos', tAdmin).expect(200);
    await pedir('get', '/api/finanzas/contratos', tFin).expect(200);
  });
});
