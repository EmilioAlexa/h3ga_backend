import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { exigirBaseDePruebas, VARIABLE_BASE_DESECHABLE } from './guarda-base-pruebas';
import { UsuariosRutaService } from '../src/gestion/usuarios-ruta/usuarios-ruta.service';

// Usuarios y catálogos de compatibilidad con el contrato de Isaac (/api/ruta/usuarios, /api/ruta/auxiliares,
// /api/ruta/catalogos/roles y /tipos-asesor) contra PostgreSQL de pruebas real. Cubre accesos por rol, que el administrador
// financiero no aparezca ni se pueda consultar, crear o editar, el mapa de ids de Ruta (1/2/3), que no haya hash en ninguna
// respuesta, alta (409 por correo con o sin mayúsculas, también en simultáneo), edición de datos sin cambio de rol ni de
// estado, restablecer contraseña y que /api/usuarios (de Emilio) no cambie. Crea sus datos y los borra.
jest.setTimeout(120_000);

const prefix = `usr-ruta-${randomUUID().slice(0, 8)}`;
const CLAVE = 'Clave-Inicial-1';
const CAMPOS_USUARIO = ['activo', 'apellido_materno', 'apellido_paterno', 'correo_electronico', 'fecha_creacion', 'id', 'nombre', 'rol_id', 'tipo_asesor_id'];

describe('Usuarios de compatibilidad bajo /api/ruta con PostgreSQL de pruebas', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;

  const roleIds: number[] = [];
  const tipoIds: number[] = [];
  const contratoIds: string[] = [];
  const tareaIds: string[] = [];
  const autorizacionIds: string[] = [];
  const desactivadosAjenos: string[] = [];
  const clienteIds: string[] = [];
  const extraIds: { servicio?: number; estado?: number } = {};
  const rolDb: Record<string, number> = {};
  let admin: string;
  let asesor: string;
  let auxiliar: string;
  let auxiliarInactivo: string;
  let financiero: string;
  let tAdmin: string;
  let tAsesor: string;
  let tAux: string;
  let tFin: string;
  let tipoA: number;
  let tipoB: number;

  const server = () => app.getHttpServer();
  const pedir = (metodo: 'get' | 'post' | 'patch', ruta: string, token?: string, cuerpo?: object) => {
    const r = request(server())[metodo](ruta);
    if (token) r.set('Authorization', `Bearer ${token}`);
    return cuerpo ? r.send(cuerpo) : r;
  };
  const correo = (s: string) => `${prefix}.${s}@example.test`;

  async function rol(nombre: string) {
    const existente = await prisma.roles.findUnique({ where: { nombre } });
    if (existente) return existente.id;
    const fila = await prisma.roles.create({ data: { nombre, descripcion: `${prefix} test` } });
    roleIds.push(fila.id);
    return fila.id;
  }
  async function usuario(nombreRol: string, sufijo: string, extra: Record<string, unknown> = {}) {
    const fila = await prisma.usuarios.create({
      data: {
        rol_id: rolDb[nombreRol],
        nombre: 'Prueba',
        apellido_paterno: `${prefix}-${sufijo}`,
        apellido_materno: 'Materno',
        correo_electronico: correo(sufijo),
        password_hash: await bcrypt.hash(CLAVE, 4),
        ...extra,
      },
    });
    return fila.id;
  }
  const cuerpoAlta = (sufijo: string, extra: Record<string, unknown> = {}) => ({
    rol_id: 1,
    nombre: 'Nueva',
    apellido_paterno: `Persona-${sufijo}`,
    apellido_materno: 'Segunda',
    correo_electronico: correo(sufijo),
    contrasena: 'Contrasena-1',
    ...extra,
  });
  const hashDe = async (id: string) => (await prisma.usuarios.findUniqueOrThrow({ where: { id }, select: { password_hash: true } })).password_hash;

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

    for (const n of ['asesor', 'auxiliar administrativo', 'administrador', 'administrador financiero']) rolDb[n] = await rol(n);
    const a = await prisma.tipos_asesor.create({ data: { nombre: `${prefix}-A`, descripcion: 'tipo A' } });
    const b = await prisma.tipos_asesor.create({ data: { nombre: `${prefix}-B` } });
    tipoA = a.id;
    tipoB = b.id;
    tipoIds.push(a.id, b.id);

    admin = await usuario('administrador', 'admin');
    asesor = await usuario('asesor', 'asesor', { tipo_asesor_id: tipoA });
    auxiliar = await usuario('auxiliar administrativo', 'aux', { nombre: 'Beto', apellido_materno: null });
    auxiliarInactivo = await usuario('auxiliar administrativo', 'auxinactivo', { nombre: 'Ana', activo: false });
    financiero = await usuario('administrador financiero', 'fin');
    [tAdmin, tAsesor, tAux, tFin] = await Promise.all([admin, asesor, auxiliar, financiero].map((id) => jwt.signAsync({ sub: id })));
  }, 60_000);

  afterAll(async () => {
    try {
      if (!prisma) return;
      if (desactivadosAjenos.length) await prisma.usuarios.updateMany({ where: { id: { in: desactivadosAjenos } }, data: { activo: true } });
      await prisma.tareas_auxiliar.deleteMany({ where: { id: { in: tareaIds } } });
      await prisma.cliente_auxiliares.deleteMany({ where: { id: { in: autorizacionIds } } });
      await prisma.contratos.deleteMany({ where: { id: { in: contratoIds } } });
      await prisma.clientes.deleteMany({ where: { id: { in: clienteIds } } });
      if (extraIds.servicio) await prisma.servicios.deleteMany({ where: { id: extraIds.servicio } });
      if (extraIds.estado) await prisma.estados_contratos.deleteMany({ where: { id: extraIds.estado } });
      await prisma.usuarios.deleteMany({ where: { correo_electronico: { startsWith: prefix } } });
      await prisma.tipos_asesor.deleteMany({ where: { id: { in: tipoIds } } });
      await prisma.roles.deleteMany({ where: { id: { in: roleIds } } });
    } finally {
      await app?.close();
    }
  }, 120_000);

  describe('accesos por rol', () => {
    it('sin token: 401 en todas las rutas', async () => {
      for (const ruta of [`/api/ruta/usuarios`, `/api/ruta/usuarios/${randomUUID()}`, '/api/ruta/auxiliares', '/api/ruta/catalogos/roles', '/api/ruta/catalogos/tipos-asesor']) {
        await pedir('get', ruta).expect(401);
      }
      await pedir('post', '/api/ruta/usuarios', undefined, cuerpoAlta('sin-token')).expect(401);
      await pedir('patch', `/api/ruta/usuarios/${randomUUID()}`, undefined, { nombre: 'X' }).expect(401);
      await pedir('patch', `/api/ruta/usuarios/${randomUUID()}/contrasena`, undefined, { contrasena: 'Otra-Clave-1' }).expect(401);
    });

    it('usuarios (lectura, alta, edición y contraseña): solo el administrador; asesor, auxiliar y financiero reciben 403', async () => {
      for (const t of [tAsesor, tAux, tFin]) {
        await pedir('get', '/api/ruta/usuarios', t).expect(403);
        await pedir('get', `/api/ruta/usuarios/${asesor}`, t).expect(403);
        await pedir('post', '/api/ruta/usuarios', t, cuerpoAlta('403')).expect(403);
        await pedir('patch', `/api/ruta/usuarios/${asesor}`, t, { nombre: 'Nadie' }).expect(403);
        await pedir('patch', `/api/ruta/usuarios/${asesor}/contrasena`, t, { contrasena: 'Otra-Clave-1' }).expect(403);
      }
      expect(await prisma.usuarios.findFirst({ where: { correo_electronico: correo('403') } })).toBeNull();
    });

    it('auxiliares: asesor y administrador sí; auxiliar y financiero 403', async () => {
      await pedir('get', '/api/ruta/auxiliares', tAsesor).expect(200);
      await pedir('get', '/api/ruta/auxiliares', tAdmin).expect(200);
      await pedir('get', '/api/ruta/auxiliares', tAux).expect(403);
      await pedir('get', '/api/ruta/auxiliares', tFin).expect(403);
    });

    it('catálogos: los tres roles de Ruta sí; el financiero 403', async () => {
      for (const ruta of ['/api/ruta/catalogos/roles', '/api/ruta/catalogos/tipos-asesor']) {
        for (const t of [tAdmin, tAsesor, tAux]) await pedir('get', ruta, t).expect(200);
        await pedir('get', ruta, tFin).expect(403);
      }
    });
  });

  describe('catálogos y auxiliares', () => {
    it('roles: ids de Ruta 1/2/3 en orden, nombres de Isaac y sin el administrador financiero', async () => {
      const r = await pedir('get', '/api/ruta/catalogos/roles', tAdmin).expect(200);
      expect(r.body).toEqual([
        { id: 1, nombre: 'Asesor', descripcion: expect.anything() },
        { id: 2, nombre: 'Auxiliar Administrativo', descripcion: expect.anything() },
        { id: 3, nombre: 'Supervisor Operativo (Admin)', descripcion: expect.anything() },
      ]);
      expect(JSON.stringify(r.body)).not.toMatch(/financiero/i);
    });

    it('tipos de asesor: arreglo plano con id, nombre, descripcion y activo (incluye los de la prueba)', async () => {
      const r = await pedir('get', '/api/ruta/catalogos/tipos-asesor', tAsesor).expect(200);
      expect(Array.isArray(r.body)).toBe(true);
      const mios = (r.body as { id: number }[]).filter((t) => [tipoA, tipoB].includes(t.id));
      expect(mios).toEqual([
        { id: tipoA, nombre: `${prefix}-A`, descripcion: 'tipo A', activo: true },
        { id: tipoB, nombre: `${prefix}-B`, descripcion: null, activo: true },
      ]);
    });

    it('auxiliares: solo rol auxiliar, activos e inactivos, forma exacta, apellido_materno vacío y sin datos de acceso', async () => {
      const r = await pedir('get', '/api/ruta/auxiliares', tAsesor).expect(200);
      const lista = r.body as Record<string, unknown>[];
      const mios = lista.filter((u) => String(u.correo_electronico).startsWith(prefix));
      expect(mios.map((u) => u.id)).toEqual([auxiliarInactivo, auxiliar]); // por nombre: Ana, Beto
      expect(Object.keys(mios[0]).sort()).toEqual(['activo', 'apellido_materno', 'apellido_paterno', 'correo_electronico', 'id', 'nombre']);
      expect(mios[0].activo).toBe(false);
      expect(mios[1].apellido_materno).toBe('');
      expect(lista.some((u) => u.id === asesor || u.id === admin || u.id === financiero)).toBe(false);
      expect(JSON.stringify(r.body)).not.toMatch(/hash|contrasena|password/i);
    });
  });

  describe('lectura', () => {
    it('lista: forma de UsuarioRespuesta de Isaac, ids de Ruta y sin el administrador financiero ni hash', async () => {
      const r = await pedir('get', '/api/ruta/usuarios', tAdmin).expect(200);
      const lista = r.body as Record<string, unknown>[];
      expect(Array.isArray(lista)).toBe(true);
      const porId = new Map(lista.map((u) => [u.id as string, u]));
      expect(porId.has(financiero)).toBe(false);
      expect(lista.every((u) => [1, 2, 3].includes(u.rol_id as number))).toBe(true);
      const a = porId.get(asesor)!;
      expect(Object.keys(a).sort()).toEqual(CAMPOS_USUARIO);
      expect(a).toMatchObject({ rol_id: 1, tipo_asesor_id: tipoA, apellido_materno: 'Materno', activo: true });
      expect(typeof a.fecha_creacion).toBe('string');
      expect(porId.get(admin)).toMatchObject({ rol_id: 3, tipo_asesor_id: null });
      expect(porId.get(auxiliar)).toMatchObject({ rol_id: 2, apellido_materno: '' });
      expect(JSON.stringify(r.body)).not.toMatch(/hash|password|contrasena/i);
    });

    it('lista: orden por correo y filtro activo=true|false; un valor inválido es 400', async () => {
      const todos = ((await pedir('get', '/api/ruta/usuarios', tAdmin).expect(200)).body as { correo_electronico: string }[]).map((u) => u.correo_electronico);
      expect(todos).toEqual([...todos].sort());
      const activos = (await pedir('get', '/api/ruta/usuarios?activo=true', tAdmin).expect(200)).body as { id: string; activo: boolean }[];
      const inactivos = (await pedir('get', '/api/ruta/usuarios?activo=false', tAdmin).expect(200)).body as { id: string; activo: boolean }[];
      expect(activos.every((u) => u.activo)).toBe(true);
      expect(inactivos.every((u) => !u.activo)).toBe(true);
      expect(inactivos.map((u) => u.id)).toContain(auxiliarInactivo);
      expect(activos.map((u) => u.id)).not.toContain(auxiliarInactivo);
      await pedir('get', '/api/ruta/usuarios?activo=quizas', tAdmin).expect(400);
    });

    it('obtener: 200 con la misma forma; el financiero, un id inexistente y uno mal formado no se revelan', async () => {
      const r = await pedir('get', `/api/ruta/usuarios/${asesor}`, tAdmin).expect(200);
      expect(r.body).toMatchObject({ id: asesor, rol_id: 1 });
      await pedir('get', `/api/ruta/usuarios/${financiero}`, tAdmin).expect(404);
      await pedir('get', `/api/ruta/usuarios/${randomUUID()}`, tAdmin).expect(404);
      await pedir('get', '/api/ruta/usuarios/no-es-uuid', tAdmin).expect(400);
    });
  });

  describe('alta', () => {
    it('crea un asesor con tipo: 201, forma exacta, correo en minúsculas, hash bcrypt y puede iniciar sesión', async () => {
      const r = await pedir('post', '/api/ruta/usuarios', tAdmin, cuerpoAlta('alta1', { tipo_asesor_id: tipoB, correo_electronico: correo('ALTA1').toUpperCase() })).expect(201);
      expect(r.body).toMatchObject({ rol_id: 1, tipo_asesor_id: tipoB, nombre: 'Nueva', apellido_materno: 'Segunda', correo_electronico: correo('alta1'), activo: true });
      expect(Object.keys(r.body).sort()).toEqual(CAMPOS_USUARIO);
      expect(JSON.stringify(r.body)).not.toMatch(/hash|password|contrasena/i);
      const fila = await prisma.usuarios.findUniqueOrThrow({ where: { id: r.body.id }, include: { roles: true } });
      expect(fila.roles.nombre).toBe('asesor');
      expect(fila.password_hash).toMatch(/^\$2[aby]\$10\$/);
      expect(await bcrypt.compare('Contrasena-1', fila.password_hash!)).toBe(true);
      const login = await request(server()).post('/api/auth/login').send({ correo_electronico: correo('alta1'), contrasena: 'Contrasena-1' });
      expect(login.status).toBe(201);
    });

    it('ids de Ruta: 2 crea auxiliar administrativo y 3 administrador (supervisor)', async () => {
      const aux = await pedir('post', '/api/ruta/usuarios', tAdmin, cuerpoAlta('alta-aux', { rol_id: 2 })).expect(201);
      const sup = await pedir('post', '/api/ruta/usuarios', tAdmin, cuerpoAlta('alta-sup', { rol_id: 3 })).expect(201);
      expect(aux.body.rol_id).toBe(2);
      expect(sup.body.rol_id).toBe(3);
      const filas = await prisma.usuarios.findMany({ where: { id: { in: [aux.body.id, sup.body.id] } }, include: { roles: true } });
      expect(filas.map((f) => f.roles.nombre).sort()).toEqual(['administrador', 'auxiliar administrativo']);
    });

    it('apellido_materno omitido o vacío: se devuelve "" y se guarda NULL; activo=false se respeta', async () => {
      const r = await pedir('post', '/api/ruta/usuarios', tAdmin, cuerpoAlta('alta-vacio', { rol_id: 2, apellido_materno: '  ', activo: false })).expect(201);
      expect(r.body).toMatchObject({ apellido_materno: '', activo: false });
      expect((await prisma.usuarios.findUniqueOrThrow({ where: { id: r.body.id } })).apellido_materno).toBeNull();
      const { apellido_materno: _omitido, ...sinMaterno } = cuerpoAlta('alta-sinmat', { rol_id: 2 });
      const r2 = await pedir('post', '/api/ruta/usuarios', tAdmin, sinMaterno).expect(201);
      expect(r2.body.apellido_materno).toBe('');
    });

    it.each([
      ['rol_id 4 (no es un id de Ruta)', { rol_id: 4 }],
      ['rol_id 0', { rol_id: 0 }],
      ['rol_id inexistente', { rol_id: 999 }],
      ['rol_id fuera de SMALLINT', { rol_id: 40000 }],
      ['rol_id no entero', { rol_id: 1.5 }],
      ['tipo_asesor_id para un auxiliar', { rol_id: 2, tipo_asesor_id: 1 }],
      ['tipo_asesor_id inexistente', { tipo_asesor_id: 32000 }],
      ['contraseña de 7 caracteres', { contrasena: '1234567' }],
      ['contraseña de 73 caracteres', { contrasena: 'x'.repeat(73) }],
      ['correo inválido', { correo_electronico: 'no-es-correo' }],
      ['nombre vacío', { nombre: '   ' }],
      ['campo extra (password_hash)', { password_hash: 'x' }],
      ['campo extra (roles)', { roles: { nombre: 'administrador financiero' } }],
    ])('rechaza con 400: %s', async (_n, extra) => {
      const sufijo = `mala-${randomUUID().slice(0, 6)}`;
      await pedir('post', '/api/ruta/usuarios', tAdmin, cuerpoAlta(sufijo, extra)).expect(400);
      expect(await prisma.usuarios.findFirst({ where: { correo_electronico: correo(sufijo) } })).toBeNull();
    });

    it('no se puede crear un administrador financiero por ninguna vía', async () => {
      const antes = await prisma.usuarios.count({ where: { rol_id: rolDb['administrador financiero'] } });
      for (const rol_id of [0, 1, 2, 3, 4, 5, 999]) {
        const r = await pedir('post', '/api/ruta/usuarios', tAdmin, cuerpoAlta(`fin-${rol_id}`, { rol_id }));
        if (r.status === 201) expect(r.body.rol_id).toBeLessThanOrEqual(3);
      }
      expect(await prisma.usuarios.count({ where: { rol_id: rolDb['administrador financiero'] } })).toBe(antes);
    });

    it('correo repetido: 409 aunque cambien las mayúsculas, sin crear nada', async () => {
      await pedir('post', '/api/ruta/usuarios', tAdmin, cuerpoAlta('dup')).expect(201);
      await pedir('post', '/api/ruta/usuarios', tAdmin, cuerpoAlta('dup')).expect(409);
      await pedir('post', '/api/ruta/usuarios', tAdmin, cuerpoAlta('dup', { correo_electronico: correo('dup').toUpperCase() })).expect(409);
      // también contra un usuario que ya existía con otro rol (el financiero)
      await pedir('post', '/api/ruta/usuarios', tAdmin, cuerpoAlta('fin', { correo_electronico: correo('fin') })).expect(409);
      expect(await prisma.usuarios.count({ where: { correo_electronico: { equals: correo('dup'), mode: 'insensitive' } } })).toBe(1);
    });

    it('seis altas simultáneas con el mismo correo: una sola 201 y cinco 409', async () => {
      const rs = await Promise.all(Array.from({ length: 6 }, () => pedir('post', '/api/ruta/usuarios', tAdmin, cuerpoAlta('carrera'))));
      expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
      expect(rs.filter((r) => r.status === 409)).toHaveLength(5);
      expect(await prisma.usuarios.count({ where: { correo_electronico: correo('carrera') } })).toBe(1);
    });
  });

  describe('edición de datos', () => {
    let id: string;
    beforeAll(async () => {
      id = (await pedir('post', '/api/ruta/usuarios', tAdmin, cuerpoAlta('edit', { tipo_asesor_id: tipoA })).expect(201)).body.id;
    });

    it('cambia nombre, apellidos y correo (a minúsculas); responde la forma completa', async () => {
      const r = await pedir('patch', `/api/ruta/usuarios/${id}`, tAdmin, {
        nombre: '  Nombre Nuevo ',
        apellido_paterno: 'Paterno Nuevo',
        apellido_materno: '',
        correo_electronico: correo('EDIT-NUEVO').toUpperCase(),
      }).expect(200);
      expect(r.body).toMatchObject({ id, rol_id: 1, nombre: 'Nombre Nuevo', apellido_paterno: 'Paterno Nuevo', apellido_materno: '', correo_electronico: correo('edit-nuevo'), activo: true });
      expect(JSON.stringify(r.body)).not.toMatch(/hash|password|contrasena/i);
      expect((await prisma.usuarios.findUniqueOrThrow({ where: { id } })).apellido_materno).toBeNull();
    });

    it('acepta el formulario completo de Isaac si rol_id y activo no cambian (la pantalla los manda siempre)', async () => {
      const r = await pedir('patch', `/api/ruta/usuarios/${id}`, tAdmin, { rol_id: 1, activo: true, tipo_asesor_id: tipoA, nombre: 'Mismo' }).expect(200);
      expect(r.body).toMatchObject({ rol_id: 1, activo: true, tipo_asesor_id: tipoA, nombre: 'Mismo' });
    });

    it('rol_id que no es de Ruta (0, 4, 999) responde 400 y no modifica nada', async () => {
      const antes = await prisma.usuarios.findUniqueOrThrow({ where: { id } });
      for (const rol_id of [0, 4, 999]) await pedir('patch', `/api/ruta/usuarios/${id}`, tAdmin, { rol_id, nombre: 'No debe guardarse' }).expect(400);
      expect(await prisma.usuarios.findUniqueOrThrow({ where: { id } })).toEqual(antes);
    });

    it('un administrador no puede desactivarse ni cambiarse el rol a sí mismo', async () => {
      await pedir('patch', `/api/ruta/usuarios/${admin}`, tAdmin, { activo: false }).expect(400);
      await pedir('patch', `/api/ruta/usuarios/${admin}`, tAdmin, { rol_id: 1 }).expect(400);
      await pedir('patch', `/api/ruta/usuarios/${admin}`, tAdmin, { rol_id: 3, activo: true, nombre: 'Prueba' }).expect(200); // mismos valores: sí
      const fila = await prisma.usuarios.findUniqueOrThrow({ where: { id: admin }, include: { roles: true } });
      expect(fila.activo).toBe(true);
      expect(fila.roles.nombre).toBe('administrador');
    });

    it('tipo_asesor_id: cambia, se quita con null, no aplica a no asesores ni acepta uno inexistente', async () => {
      expect((await pedir('patch', `/api/ruta/usuarios/${id}`, tAdmin, { tipo_asesor_id: tipoB }).expect(200)).body.tipo_asesor_id).toBe(tipoB);
      expect((await pedir('patch', `/api/ruta/usuarios/${id}`, tAdmin, { tipo_asesor_id: null }).expect(200)).body.tipo_asesor_id).toBeNull();
      await pedir('patch', `/api/ruta/usuarios/${id}`, tAdmin, { tipo_asesor_id: 32000 }).expect(400);
      await pedir('patch', `/api/ruta/usuarios/${auxiliar}`, tAdmin, { tipo_asesor_id: tipoA }).expect(400);
      expect((await prisma.usuarios.findUniqueOrThrow({ where: { id: auxiliar } })).tipo_asesor_id).toBeNull();
    });

    it('correo de otro usuario: 409 (con otras mayúsculas también); el propio correo no choca consigo mismo', async () => {
      await pedir('patch', `/api/ruta/usuarios/${id}`, tAdmin, { correo_electronico: correo('aux') }).expect(409);
      await pedir('patch', `/api/ruta/usuarios/${id}`, tAdmin, { correo_electronico: correo('AUX').toUpperCase() }).expect(409);
      await pedir('patch', `/api/ruta/usuarios/${id}`, tAdmin, { correo_electronico: correo('edit-nuevo').toUpperCase() }).expect(200);
    });

    it.each([
      ['cuerpo vacío', {}],
      ['nombre vacío', { nombre: '  ' }],
      ['correo inválido', { correo_electronico: 'x' }],
      ['contrasena (no se cambia aquí)', { contrasena: 'Otra-Clave-1' }],
      ['password_hash', { password_hash: 'x' }],
      ['fecha_creacion', { fecha_creacion: '2020-01-01' }],
    ])('400: %s', async (_n, cuerpo) => {
      await pedir('patch', `/api/ruta/usuarios/${id}`, tAdmin, cuerpo).expect(400);
    });

    it('el administrador financiero no se puede editar (404) y no cambia', async () => {
      const antes = await prisma.usuarios.findUniqueOrThrow({ where: { id: financiero } });
      await pedir('patch', `/api/ruta/usuarios/${financiero}`, tAdmin, { nombre: 'Intruso' }).expect(404);
      await pedir('patch', `/api/ruta/usuarios/${financiero}`, tAdmin, { rol_id: 3 }).expect(404);
      expect(await prisma.usuarios.findUniqueOrThrow({ where: { id: financiero } })).toEqual(antes);
      await pedir('patch', `/api/ruta/usuarios/${randomUUID()}`, tAdmin, { nombre: 'X' }).expect(404);
      await pedir('patch', '/api/ruta/usuarios/no-es-uuid', tAdmin, { nombre: 'X' }).expect(400);
    });
  });

  describe('tipo_asesor_id con contratos asociados', () => {
    async function contratoDe(asesorId: string, sufijo: string) {
      if (!extraIds.servicio) {
        extraIds.servicio = (await prisma.servicios.create({ data: { nombre: `${prefix}-servicio` } })).id;
        extraIds.estado = (await prisma.estados_contratos.create({ data: { nombre: `${prefix}-est`.slice(0, 50), orden: 1 } })).id;
      }
      const cliente = await prisma.clientes.create({ data: { nombre: 'Rosa', apellido_paterno: `${prefix}-${sufijo}`, asesor_id: asesorId } });
      clienteIds.push(cliente.id);
      const contrato = await prisma.contratos.create({
        data: {
          cliente_id: cliente.id,
          servicio_id: extraIds.servicio,
          asesor_id: asesorId,
          folio: `${prefix}-${sufijo}`.toUpperCase().slice(0, 50),
          fecha_contrato: new Date('2026-12-01'),
          estado_contrato_id: extraIds.estado!,
        },
      });
      contratoIds.push(contrato.id);
    }
    const nuevoAsesor = async (sufijo: string) =>
      (await pedir('post', '/api/ruta/usuarios', tAdmin, cuerpoAlta(sufijo, { tipo_asesor_id: tipoA })).expect(201)).body.id as string;
    const tipoDe = async (id: string) => (await prisma.usuarios.findUniqueOrThrow({ where: { id } })).tipo_asesor_id;

    it('sin contratos: el tipo de asesor se puede cambiar y quitar', async () => {
      const id = await nuevoAsesor('tipo-sin');
      expect((await pedir('patch', `/api/ruta/usuarios/${id}`, tAdmin, { tipo_asesor_id: tipoB }).expect(200)).body.tipo_asesor_id).toBe(tipoB);
      expect((await pedir('patch', `/api/ruta/usuarios/${id}`, tAdmin, { tipo_asesor_id: null }).expect(200)).body.tipo_asesor_id).toBeNull();
      expect((await pedir('patch', `/api/ruta/usuarios/${id}`, tAdmin, { tipo_asesor_id: tipoA }).expect(200)).body.tipo_asesor_id).toBe(tipoA);
    });

    it('con contratos: un valor nuevo (o quitarlo) responde 409 con mensaje claro y no cambia nada', async () => {
      const id = await nuevoAsesor('tipo-con');
      await contratoDe(id, 'tipo-con');
      const antes = await prisma.usuarios.findUniqueOrThrow({ where: { id } });
      for (const tipo of [tipoB, null]) {
        const r = await pedir('patch', `/api/ruta/usuarios/${id}`, tAdmin, { tipo_asesor_id: tipo, nombre: 'No debe guardarse' }).expect(409);
        expect(r.body.message).toBe('No se puede cambiar el tipo de asesor: el asesor ya tiene contratos asociados.');
      }
      expect(await prisma.usuarios.findUniqueOrThrow({ where: { id } })).toEqual(antes);
    });

    it('con contratos: asignar un tipo a un asesor que no tenía también es un cambio (409)', async () => {
      const id = (await pedir('post', '/api/ruta/usuarios', tAdmin, cuerpoAlta('tipo-null')).expect(201)).body.id as string;
      await contratoDe(id, 'tipo-null');
      await pedir('patch', `/api/ruta/usuarios/${id}`, tAdmin, { tipo_asesor_id: tipoA }).expect(409);
      expect(await tipoDe(id)).toBeNull();
    });

    it('con contratos: el mismo valor se permite, igual que editar los demás datos', async () => {
      const id = await nuevoAsesor('tipo-igual');
      await contratoDe(id, 'tipo-igual');
      const r = await pedir('patch', `/api/ruta/usuarios/${id}`, tAdmin, { tipo_asesor_id: tipoA, nombre: 'Mismo Tipo' }).expect(200);
      expect(r.body).toMatchObject({ tipo_asesor_id: tipoA, nombre: 'Mismo Tipo' });
      await pedir('patch', `/api/ruta/usuarios/${id}`, tAdmin, { nombre: 'Solo Nombre' }).expect(200);
      expect(await tipoDe(id)).toBe(tipoA);
    });

    it('los contratos de otro asesor no bloquean el cambio', async () => {
      const conContrato = await nuevoAsesor('tipo-otro-a');
      await contratoDe(conContrato, 'tipo-otro-a');
      const libre = await nuevoAsesor('tipo-otro-b');
      await pedir('patch', `/api/ruta/usuarios/${libre}`, tAdmin, { tipo_asesor_id: tipoB }).expect(200);
      expect(await tipoDe(libre)).toBe(tipoB);
    });

    it('la validación del tipo (400) va antes: con contratos, un tipo inexistente sigue siendo 400', async () => {
      const id = await nuevoAsesor('tipo-400');
      await contratoDe(id, 'tipo-400');
      await pedir('patch', `/api/ruta/usuarios/${id}`, tAdmin, { tipo_asesor_id: 32000 }).expect(400);
    });

    it('en el alta no aplica: se puede crear un asesor con tipo aunque ya existan asesores con contratos', async () => {
      const r = await pedir('post', '/api/ruta/usuarios', tAdmin, cuerpoAlta('tipo-alta', { tipo_asesor_id: tipoB })).expect(201);
      expect(r.body.tipo_asesor_id).toBe(tipoB);
    });
  });

  describe('cambio de rol y de estado (A4)', () => {
    let n = 0;
    // Usuario propio de cada prueba, con su token. Los datos que cuelgan de él se borran en afterAll.
    async function nuevo(nombreRol: string, extra: Record<string, unknown> = {}) {
      const sufijo = `a4-${++n}-${randomUUID().slice(0, 4)}`;
      const id = await usuario(nombreRol, sufijo, extra);
      return { id, token: await jwt.signAsync({ sub: id }), correo: correo(sufijo) };
    }
    const cambiar = (id: string, cuerpo: object, token = tAdmin) => pedir('patch', `/api/ruta/usuarios/${id}`, token, cuerpo);
    const fila = (id: string) => prisma.usuarios.findUniqueOrThrow({ where: { id }, include: { roles: true } });
    async function clienteDe(asesorId: string | null, sufijo: string) {
      const c = await prisma.clientes.create({ data: { nombre: 'Rosa', apellido_paterno: `${prefix}-a4-${sufijo}-${randomUUID().slice(0, 4)}`, asesor_id: asesorId } });
      clienteIds.push(c.id);
      return c.id;
    }
    async function contratoA4(asesorId: string, clienteId: string) {
      if (!extraIds.servicio) {
        extraIds.servicio = (await prisma.servicios.create({ data: { nombre: `${prefix}-servicio` } })).id;
        extraIds.estado = (await prisma.estados_contratos.create({ data: { nombre: `${prefix}-est`.slice(0, 50), orden: 1 } })).id;
      }
      const c = await prisma.contratos.create({
        data: {
          cliente_id: clienteId,
          servicio_id: extraIds.servicio,
          asesor_id: asesorId,
          folio: `${prefix}-a4-${randomUUID().slice(0, 6)}`.toUpperCase().slice(0, 50),
          fecha_contrato: new Date('2026-12-01'),
          estado_contrato_id: extraIds.estado!,
        },
      });
      contratoIds.push(c.id);
    }
    const autorizar = async (clienteId: string, auxiliarId: string, activo = true) => {
      const a = await prisma.cliente_auxiliares.create({ data: { cliente_id: clienteId, auxiliar_id: auxiliarId, autorizado_por: admin, activo } });
      autorizacionIds.push(a.id);
    };
    const tarea = async (clienteId: string, auxiliarId: string, estatus: 'pendiente' | 'en_revision' | 'validada' | 'cancelada') => {
      const t = await prisma.tareas_auxiliar.create({ data: { cliente_id: clienteId, titulo: 'T', instrucciones: 'I', asignado_por: admin, auxiliar_id: auxiliarId, estatus } });
      tareaIds.push(t.id);
    };

    // Deja activo solo a los administradores de la prueba: el resto de la base se restaura en afterAll.
    async function aislarAdministradores(propios: string[]) {
      exigirBaseDePruebas(); // desactiva administradores ajenos: solo en una base de pruebas
      const otros = await prisma.usuarios.findMany({ where: { activo: true, roles: { nombre: 'administrador' }, id: { notIn: propios } }, select: { id: true } });
      desactivadosAjenos.push(...otros.map((o) => o.id));
      await prisma.usuarios.updateMany({ where: { id: { in: otros.map((o) => o.id) } }, data: { activo: false } });
    }
    async function restaurarAjenos() {
      await prisma.usuarios.updateMany({ where: { id: { in: desactivadosAjenos } }, data: { activo: true } });
      desactivadosAjenos.length = 0;
    }

    describe('cambio de rol', () => {
      it('un asesor sin clientes ni contratos pasa a auxiliar: rol traducido, tipo_asesor_id en NULL y respuesta con ids de Ruta', async () => {
        const u = await nuevo('asesor', { tipo_asesor_id: tipoA });
        const r = await cambiar(u.id, { rol_id: 2 }).expect(200);
        expect(r.body).toMatchObject({ id: u.id, rol_id: 2, tipo_asesor_id: null, activo: true });
        expect(Object.keys(r.body).sort()).toEqual(CAMPOS_USUARIO);
        const f = await fila(u.id);
        expect(f.roles.nombre).toBe('auxiliar administrativo');
        expect(f.tipo_asesor_id).toBeNull();
      });

      it('de auxiliar a asesor (con tipo en el mismo cuerpo) y de asesor a administrador; el rol rige en la siguiente petición', async () => {
        const u = await nuevo('auxiliar administrativo');
        await pedir('get', '/api/ruta/auxiliares', u.token).expect(403);
        const r = await cambiar(u.id, { rol_id: 1, tipo_asesor_id: tipoB }).expect(200);
        expect(r.body).toMatchObject({ rol_id: 1, tipo_asesor_id: tipoB });
        await pedir('get', '/api/ruta/auxiliares', u.token).expect(200); // ya es asesor
        await pedir('get', '/api/ruta/usuarios', u.token).expect(403);
        await cambiar(u.id, { rol_id: 3 }).expect(200);
        expect((await fila(u.id)).tipo_asesor_id).toBeNull();
        await pedir('get', '/api/ruta/usuarios', u.token).expect(200); // ya es administrador
      });

      it('al salir de asesor, un tipo_asesor_id con valor en el mismo cuerpo es 400 y no cambia nada', async () => {
        const u = await nuevo('asesor', { tipo_asesor_id: tipoA });
        await cambiar(u.id, { rol_id: 2, tipo_asesor_id: tipoB }).expect(400);
        const f = await fila(u.id);
        expect([f.roles.nombre, f.tipo_asesor_id]).toEqual(['asesor', tipoA]);
      });

      it('asesor con clientes: 409 y no cambia rol ni tipo; el cliente conserva su asesor', async () => {
        const u = await nuevo('asesor', { tipo_asesor_id: tipoA });
        const cliente = await clienteDe(u.id, 'cli');
        const r = await cambiar(u.id, { rol_id: 2 }).expect(409);
        expect(r.body.message).toMatch(/clientes o contratos/);
        const f = await fila(u.id);
        expect([f.roles.nombre, f.tipo_asesor_id]).toEqual(['asesor', tipoA]);
        expect((await prisma.clientes.findUniqueOrThrow({ where: { id: cliente } })).asesor_id).toBe(u.id);
      });

      it('asesor con contratos (aunque el cliente sea de otro asesor): 409', async () => {
        const u = await nuevo('asesor');
        const otro = await nuevo('asesor');
        await contratoA4(u.id, await clienteDe(otro.id, 'ctr'));
        await cambiar(u.id, { rol_id: 3 }).expect(409);
        expect((await fila(u.id)).roles.nombre).toBe('asesor');
      });

      it('auxiliar con autorizaciones activas: 409; con la autorización inactiva ya se permite', async () => {
        const u = await nuevo('auxiliar administrativo');
        await autorizar(await clienteDe(null, 'aut-act'), u.id);
        const r = await cambiar(u.id, { rol_id: 1 }).expect(409);
        expect(r.body.message).toMatch(/autorizaciones activas o tareas abiertas/);
        expect((await fila(u.id)).roles.nombre).toBe('auxiliar administrativo');
        await prisma.cliente_auxiliares.updateMany({ where: { auxiliar_id: u.id }, data: { activo: false } });
        await cambiar(u.id, { rol_id: 1 }).expect(200);
      });

      it('auxiliar con tareas abiertas: 409 (pendiente y en revisión); con tareas validadas o canceladas se permite', async () => {
        const u = await nuevo('auxiliar administrativo');
        const cliente = await clienteDe(null, 'tarea');
        await tarea(cliente, u.id, 'pendiente');
        await cambiar(u.id, { rol_id: 3 }).expect(409);
        await prisma.tareas_auxiliar.updateMany({ where: { auxiliar_id: u.id }, data: { estatus: 'en_revision' } });
        await cambiar(u.id, { rol_id: 3 }).expect(409);
        await prisma.tareas_auxiliar.updateMany({ where: { auxiliar_id: u.id }, data: { estatus: 'validada' } });
        await tarea(cliente, u.id, 'cancelada');
        await cambiar(u.id, { rol_id: 3 }).expect(200);
        expect((await fila(u.id)).roles.nombre).toBe('administrador');
      });

      it('el administrador financiero no se asigna (rol_id 4, 5 y 999 son 400) ni se toca: rol y estado dan 404 y no cambia', async () => {
        const u = await nuevo('asesor');
        for (const rol_id of [4, 5, 999]) await cambiar(u.id, { rol_id }).expect(400);
        expect((await fila(u.id)).roles.nombre).toBe('asesor');
        const antes = await prisma.usuarios.findUniqueOrThrow({ where: { id: financiero } });
        for (const cuerpo of [{ activo: false }, { rol_id: 1 }, { rol_id: 3, activo: false }]) await cambiar(financiero, cuerpo).expect(404);
        expect(await prisma.usuarios.findUniqueOrThrow({ where: { id: financiero } })).toEqual(antes);
      });
    });

    describe('desactivar y reactivar', () => {
      it('asesor con clientes y contratos y auxiliar con autorizaciones y tareas: se desactivan (200) y no se toca nada de lo suyo', async () => {
        const ase = await nuevo('asesor');
        const cliente = await clienteDe(ase.id, 'des');
        await contratoA4(ase.id, cliente);
        const aux = await nuevo('auxiliar administrativo');
        await autorizar(cliente, aux.id);
        await tarea(cliente, aux.id, 'pendiente');
        expect((await cambiar(ase.id, { activo: false }).expect(200)).body.activo).toBe(false);
        expect((await cambiar(aux.id, { activo: false }).expect(200)).body.activo).toBe(false);
        expect((await prisma.clientes.findUniqueOrThrow({ where: { id: cliente } })).asesor_id).toBe(ase.id);
        expect(await prisma.contratos.count({ where: { asesor_id: ase.id } })).toBe(1);
        expect(await prisma.cliente_auxiliares.count({ where: { auxiliar_id: aux.id, activo: true } })).toBe(1);
        expect(await prisma.tareas_auxiliar.count({ where: { auxiliar_id: aux.id, estatus: 'pendiente' } })).toBe(1);
        // desactivar a quien ya está inactivo no falla
        await cambiar(ase.id, { activo: false }).expect(200);
      });

      it('el token del desactivado da 401 al instante en /api/clientes y en /api/ruta/...; el login también; reactivar le devuelve el acceso', async () => {
        const u = await nuevo('asesor');
        await pedir('get', '/api/clientes', u.token).expect(200);
        await pedir('get', '/api/ruta/catalogos/roles', u.token).expect(200);

        await cambiar(u.id, { activo: false }).expect(200);
        await pedir('get', '/api/clientes', u.token).expect(401);
        await pedir('get', '/api/ruta/catalogos/roles', u.token).expect(401);
        await pedir('get', '/api/ruta/auxiliares', u.token).expect(401);
        for (const ruta of ['/api/auth/login', '/api/ruta/auth/login']) {
          await request(server()).post(ruta).send({ correo_electronico: u.correo, contrasena: CLAVE }).expect(401);
        }

        await cambiar(u.id, { activo: true }).expect(200);
        await pedir('get', '/api/clientes', u.token).expect(200); // el mismo token de antes
        await pedir('get', '/api/ruta/catalogos/roles', u.token).expect(200);
        for (const ruta of ['/api/auth/login', '/api/ruta/auth/login']) {
          expect([200, 201]).toContain((await request(server()).post(ruta).send({ correo_electronico: u.correo, contrasena: CLAVE })).status);
        }
      });

      it('un administrador desactivado por otro pierde el acceso a /api/ruta/usuarios al instante', async () => {
        const otroAdmin = await nuevo('administrador');
        await pedir('get', '/api/ruta/usuarios', otroAdmin.token).expect(200);
        await cambiar(otroAdmin.id, { activo: false }).expect(200); // hay al menos otro administrador activo: el del token
        await pedir('get', '/api/ruta/usuarios', otroAdmin.token).expect(401);
        await cambiar(otroAdmin.id, { activo: true }).expect(200);
        await pedir('get', '/api/ruta/usuarios', otroAdmin.token).expect(200);
      });

      it('aparece en los filtros activo=false y activo=true según su estado', async () => {
        const u = await nuevo('auxiliar administrativo');
        await cambiar(u.id, { activo: false }).expect(200);
        const ids = async (q: string) => ((await pedir('get', `/api/ruta/usuarios?activo=${q}`, tAdmin).expect(200)).body as { id: string }[]).map((x) => x.id);
        expect(await ids('false')).toContain(u.id);
        expect(await ids('true')).not.toContain(u.id);
        await cambiar(u.id, { activo: true }).expect(200);
        expect(await ids('true')).toContain(u.id);
      });
    });

    describe('protección de administradores', () => {
      afterEach(restaurarAjenos);

      describe('candado de la base de pruebas', () => {
        const con = (url?: string, extra: Record<string, string> = {}) => ({ ...(url ? { DATABASE_URL: url } : {}), ...extra }) as NodeJS.ProcessEnv;
        it('acepta una base con "test" o "e2e" en el nombre, o la variable explícita', () => {
          for (const u of ['postgresql://u:p@localhost:5433/h3ga_finanzas_test?schema=public', 'postgresql://u@localhost/h3ga_E2E', 'postgresql://u@localhost/TESTING']) {
            expect(() => exigirBaseDePruebas(con(u))).not.toThrow();
          }
          expect(() => exigirBaseDePruebas(con('postgresql://u@localhost/h3ga_finanzas', { [VARIABLE_BASE_DESECHABLE]: '1' }))).not.toThrow();
        });

        it('rechaza con mensaje claro cualquier otra base, la variable en otro valor, y una URL ausente o inválida', () => {
          for (const e of [
            con('postgresql://u:p@localhost:5432/h3ga_finanzas'),
            con('postgresql://u@localhost/h3ga_dev?schema=test'), // "test" fuera del nombre de la base no cuenta
            con('postgresql://u@localhost/h3ga_finanzas', { [VARIABLE_BASE_DESECHABLE]: '0' }),
            con(),
            con('esto no es una url'),
          ]) {
            expect(() => exigirBaseDePruebas(e)).toThrow(/Prueba destructiva rechazada.*"test" ni "e2e".*H3GA_E2E_BASE_DESECHABLE=1/s);
          }
        });

        it('aislarAdministradores se niega antes de tocar a nadie si la base no es de pruebas', async () => {
          const url = process.env.DATABASE_URL;
          const antes = await prisma.usuarios.count({ where: { activo: true, roles: { nombre: 'administrador' } } });
          process.env.DATABASE_URL = 'postgresql://u:p@localhost:5433/h3ga_finanzas';
          try {
            await expect(aislarAdministradores([])).rejects.toThrow(/Prueba destructiva rechazada/);
          } finally {
            process.env.DATABASE_URL = url;
          }
          expect(desactivadosAjenos).toHaveLength(0);
          expect(await prisma.usuarios.count({ where: { activo: true, roles: { nombre: 'administrador' } } })).toBe(antes);
        });
      });

      it('propio usuario: no puede desactivarse (400) ni cambiarse el rol (400), ni siquiera siendo el único administrador', async () => {
        const solo = await nuevo('administrador');
        await aislarAdministradores([solo.id]);
        await cambiar(solo.id, { activo: false }, solo.token).expect(400);
        await cambiar(solo.id, { rol_id: 1 }, solo.token).expect(400);
        expect(await fila(solo.id)).toMatchObject({ activo: true, roles: { nombre: 'administrador' } });
      });

      it('con otro administrador activo se puede desactivar o cambiar de rol a un administrador', async () => {
        const a = await nuevo('administrador');
        const b = await nuevo('administrador');
        await cambiar(b.id, { activo: false }, a.token).expect(200);
        await cambiar(b.id, { activo: true }, a.token).expect(200);
        await cambiar(b.id, { rol_id: 2 }, a.token).expect(200);
        expect((await fila(b.id)).roles.nombre).toBe('auxiliar administrativo');
      });

      it('último administrador activo: 409 al desactivarlo y al quitarle el rol (el servicio, con un actor que ya no cuenta), sin cambios', async () => {
        const servicio = app.get(UsuariosRutaService);
        const ultimo = await nuevo('administrador');
        await aislarAdministradores([ultimo.id]);
        const fantasma = randomUUID();
        await expect(servicio.actualizar(ultimo.id, { activo: false }, fantasma)).rejects.toMatchObject({ status: 409 });
        await expect(servicio.actualizar(ultimo.id, { rol_id: 1 }, fantasma)).rejects.toMatchObject({ status: 409 });
        expect(await fila(ultimo.id)).toMatchObject({ activo: true, roles: { nombre: 'administrador' } });
        // un administrador inactivo no cuenta como activo, pero sí se puede reactivar
        await prisma.usuarios.update({ where: { id: ultimo.id }, data: { activo: false } });
        await expect(servicio.actualizar(ultimo.id, { activo: true }, fantasma)).resolves.toMatchObject({ activo: true });
      });

      it('carrera: dos administradores se desactivan a la vez (o se cambian el rol): nunca quedan cero activos', async () => {
        const a = await nuevo('administrador');
        const b = await nuevo('administrador');
        await aislarAdministradores([a.id, b.id]);
        const activos = () => prisma.usuarios.count({ where: { id: { in: [a.id, b.id] }, activo: true, roles: { nombre: 'administrador' } } });
        const estados: number[] = [];
        for (let ronda = 0; ronda < 12; ronda++) {
          const cuerpo = ronda % 2 === 0 ? { activo: false } : { rol_id: 1 };
          const [ra, rb] = await Promise.all([cambiar(b.id, cuerpo, a.token), cambiar(a.id, cuerpo, b.token)]);
          const codigos = [ra.status, rb.status].sort();
          estados.push(...codigos);
          expect(codigos[0]).toBe(200); // uno gana
          expect([401, 403, 409]).toContain(codigos[1]); // el otro: 409 (último administrador), o 401 / 403 si ya perdió el acceso o el rol antes de entrar
          expect(await activos()).toBe(1);
          await prisma.usuarios.updateMany({ where: { id: { in: [a.id, b.id] } }, data: { activo: true, rol_id: rolDb['administrador'] } });
        }
        expect(estados.filter((c) => c === 200)).toHaveLength(12);
      });
    });
  });

  describe('restablecer contraseña', () => {
    it('204 sin cuerpo: el hash cambia (costo 12), la nueva sirve para iniciar sesión y la anterior ya no', async () => {
      const id = (await pedir('post', '/api/ruta/usuarios', tAdmin, cuerpoAlta('reset')).expect(201)).body.id;
      const antes = await hashDe(id);
      const r = await pedir('patch', `/api/ruta/usuarios/${id}/contrasena`, tAdmin, { contrasena: 'Clave-Nueva-99' }).expect(204);
      expect(r.text).toBe('');
      const despues = await hashDe(id);
      expect(despues).not.toBe(antes);
      expect(despues).toMatch(/^\$2[aby]\$12\$/);
      const nueva = await request(server()).post('/api/auth/login').send({ correo_electronico: correo('reset'), contrasena: 'Clave-Nueva-99' });
      const vieja = await request(server()).post('/api/auth/login').send({ correo_electronico: correo('reset'), contrasena: 'Contrasena-1' });
      expect(nueva.status).toBe(201);
      expect(vieja.status).toBe(401);
    });

    it('funciona con un usuario inactivo', async () => {
      const antes = await hashDe(auxiliarInactivo);
      await pedir('patch', `/api/ruta/usuarios/${auxiliarInactivo}/contrasena`, tAdmin, { contrasena: 'Clave-Nueva-99' }).expect(204);
      expect(await hashDe(auxiliarInactivo)).not.toBe(antes);
    });

    it.each([
      ['de 7 caracteres', '1234567'],
      ['de 73 caracteres', 'x'.repeat(73)],
      ['vacía', ''],
    ])('contraseña %s: 400 y el hash no cambia', async (_n, contrasena) => {
      const antes = await hashDe(asesor);
      await pedir('patch', `/api/ruta/usuarios/${asesor}/contrasena`, tAdmin, { contrasena }).expect(400);
      await pedir('patch', `/api/ruta/usuarios/${asesor}/contrasena`, tAdmin, {}).expect(400);
      expect(await hashDe(asesor)).toBe(antes);
    });

    it('72 caracteres es válido; el financiero y un id inexistente dan 404 y el hash del financiero no cambia', async () => {
      await pedir('patch', `/api/ruta/usuarios/${auxiliar}/contrasena`, tAdmin, { contrasena: 'x'.repeat(72) }).expect(204);
      const antes = await hashDe(financiero);
      await pedir('patch', `/api/ruta/usuarios/${financiero}/contrasena`, tAdmin, { contrasena: 'Clave-Nueva-99' }).expect(404);
      await pedir('patch', `/api/ruta/usuarios/${randomUUID()}/contrasena`, tAdmin, { contrasena: 'Clave-Nueva-99' }).expect(404);
      expect(await hashDe(financiero)).toBe(antes);
    });
  });

  describe('lo que no cambia', () => {
    it('/api/usuarios (de Emilio) sigue igual: lo ve el administrador, incluye al financiero y conserva su forma', async () => {
      const r = await pedir('get', '/api/usuarios', tAdmin).expect(200);
      const f = (r.body as { id: string; roles: { nombre: string } }[]).find((u) => u.id === financiero);
      expect(f?.roles.nombre).toBe('administrador financiero');
      await pedir('get', '/api/usuarios', tAsesor).expect(403);
    });

    it('POST /api/auth/login sigue con su contrato (rol_id de la base, sin expires_in)', async () => {
      const r = await request(server()).post('/api/auth/login').send({ correo_electronico: correo('admin'), contrasena: CLAVE }).expect(201);
      expect(r.body.usuario).toMatchObject({ id: admin, rol_id: rolDb['administrador'] });
      expect(r.body.expires_in).toBeUndefined();
    });
  });
});
