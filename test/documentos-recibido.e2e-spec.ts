import { BaseF1, iniciarBaseF1 } from './f1-base';

// Marcar un documento del cliente como recibido (PATCH /api/clientes/:clienteId/documentos/:documentoId/recibido) con la aplicación
// real y PostgreSQL de pruebas. Cubre el estatus de origen (nulo, por_confirmar, no, si), los permisos por rol, el alcance por cliente,
// los pausados, la idempotencia y el efecto en el dashboard (nulo cuenta como por_confirmar). Solo datos ficticios; crea y borra lo suyo.
jest.setTimeout(240_000);

type Estatus = 'si' | 'no' | 'por_confirmar' | null;

describe('Documento recibido con PostgreSQL de pruebas', () => {
  let base: BaseF1;
  let tipoId: number;
  let cA: string; // cliente del asesor A con auxiliar autorizado
  let cB: string; // cliente del asesor B
  let cInactivo: string; // auxiliar con autorización inactiva
  let cPausado: string;
  let auxInactivo: string;
  let tAuxInactivo: string;

  const doc = async (clienteId: string, estatus: Estatus) =>
    (await base.prisma.documentos_clientes.create({
      data: { cliente_id: clienteId, tipo_documento_id: tipoId, archivo_path: 'ficticio/ruta.pdf', nombre_archivo_original: 'ruta.pdf', mime_type: 'application/pdf', estatus, fecha_carga: new Date('2026-11-01T10:00:00Z'), subido_por: base.asesorA },
    })).id;
  const ruta = (clienteId: string, documentoId: string) => `/clientes/${clienteId}/documentos/${documentoId}/recibido`;
  const estatusEnBase = async (id: string) => (await base.prisma.documentos_clientes.findUniqueOrThrow({ where: { id } })).estatus;

  beforeAll(async () => {
    base = await iniciarBaseF1('recibido');
    tipoId = (await base.prisma.tipo_documento.findFirstOrThrow({ orderBy: { id: 'asc' }, select: { id: true } })).id;
    cA = await base.cliente(base.asesorA, 'a');
    await base.autorizar(cA, base.auxiliar, true);
    cB = await base.cliente(base.asesorB, 'b');
    cInactivo = await base.cliente(base.asesorA, 'inactivo');
    auxInactivo = await base.usuario('auxiliar administrativo', 'auxinactivo');
    await base.autorizar(cInactivo, auxInactivo, false);
    tAuxInactivo = await base.tokenDe(auxInactivo);
    cPausado = await base.cliente(base.asesorA, 'pausado', { pausado: true });
  }, 120_000);

  afterAll(async () => {
    if (!base) return;
    await base.prisma.documentos_clientes.deleteMany({ where: { cliente_id: { in: [cA, cB, cInactivo, cPausado].filter(Boolean) } } });
    await base.limpiar();
  }, 120_000);

  it.each<[string, Estatus]>([['nulo', null], ['por_confirmar', 'por_confirmar'], ['no', 'no']])('el asesor dueño marca como recibido un documento en estatus %s', async (_n, origen) => {
    const id = await doc(cA, origen);
    const antes = await base.prisma.documentos_clientes.findUniqueOrThrow({ where: { id } });
    const r = await base.patch(ruta(cA, id), base.tokens.A).expect(200);
    expect(r.body).toMatchObject({ id, cliente_id: cA, estatus: 'si', general: true });
    expect(JSON.stringify(r.body)).not.toContain('archivo_path');
    expect(await estatusEnBase(id)).toBe('si');
    // Solo cambia el estatus.
    const despues = await base.prisma.documentos_clientes.findUniqueOrThrow({ where: { id } });
    expect({ ...despues, estatus: antes.estatus }).toEqual(antes);
  });

  it('un documento sin estatus se lee como por_confirmar y tras marcarlo se lee como si', async () => {
    const id = await doc(cA, null);
    expect((await base.get(`/clientes/${cA}/documentos/${id}`, base.tokens.A).expect(200)).body.estatus).toBe('por_confirmar');
    await base.patch(ruta(cA, id), base.tokens.A).expect(200);
    expect((await base.get(`/clientes/${cA}/documentos/${id}`, base.tokens.A).expect(200)).body.estatus).toBe('si');
  });

  it('es idempotente: marcar uno que ya está en si responde 200 y lo deja igual', async () => {
    const id = await doc(cA, 'si');
    await base.patch(ruta(cA, id), base.tokens.A).expect(200);
    const r = await base.patch(ruta(cA, id), base.tokens.A).expect(200);
    expect(r.body.estatus).toBe('si');
    expect(await estatusEnBase(id)).toBe('si');
  });

  it('el auxiliar con autorización activa lo marca', async () => {
    const id = await doc(cA, null);
    await base.patch(ruta(cA, id), base.tokens.aux).expect(200);
    expect(await estatusEnBase(id)).toBe('si');
  });

  it.each([['administrador', 'admin'], ['administrador financiero', 'fin']] as const)('%s recibe 403 y el documento no cambia', async (_rol, clave) => {
    const id = await doc(cA, 'por_confirmar');
    await base.patch(ruta(cA, id), base.tokens[clave]).expect(403);
    expect(await estatusEnBase(id)).toBe('por_confirmar');
  });

  it('sin token 401', async () => {
    const id = await doc(cA, 'por_confirmar');
    await base.patch(ruta(cA, id)).expect(401);
    expect(await estatusEnBase(id)).toBe('por_confirmar');
  });

  it('alcance: otro asesor, auxiliar sin autorización activa y auxiliar con autorización inactiva reciben 404 y nada cambia', async () => {
    const idA = await doc(cA, 'por_confirmar');
    await base.patch(ruta(cA, idA), base.tokens.B).expect(404);
    const idI = await doc(cInactivo, 'por_confirmar');
    await base.patch(ruta(cInactivo, idI), tAuxInactivo).expect(404);
    await base.patch(ruta(cB, await doc(cB, 'por_confirmar')), base.tokens.aux).expect(404);
    expect(await estatusEnBase(idA)).toBe('por_confirmar');
    expect(await estatusEnBase(idI)).toBe('por_confirmar');
  });

  it('un documento de otro cliente (aun con acceso al cliente de la ruta) o inexistente responde 404 sin tocarlo', async () => {
    const ajeno = await doc(cB, 'por_confirmar');
    const r = await base.patch(ruta(cA, ajeno), base.tokens.A).expect(404);
    expect(r.body.message).toBe('Documento no encontrado.');
    expect(await estatusEnBase(ajeno)).toBe('por_confirmar');
    await base.patch(ruta(cA, '99999999-9999-4999-8999-999999999999'), base.tokens.A).expect(404);
  });

  it('id de documento o de cliente que no es UUID: 400 el del documento, 404 el del cliente', async () => {
    await base.patch(ruta(cA, 'no-es-uuid'), base.tokens.A).expect(400);
    await base.patch(ruta('no-es-uuid', '99999999-9999-4999-8999-999999999999'), base.tokens.A).expect(404);
  });

  it('cliente pausado: 409 y el documento no cambia', async () => {
    const id = await doc(cPausado, null);
    await base.patch(ruta(cPausado, id), base.tokens.A).expect(409);
    expect(await estatusEnBase(id)).toBeNull();
  });

  it('en el dashboard, marcar recibido pasa un documento de por_confirmar (también el nulo) a si', async () => {
    const dueno = await base.usuario('asesor', 'dash');
    const c = await base.cliente(dueno, 'dash');
    const nulo = await doc(c, null);
    await doc(c, 'por_confirmar');
    const t = await base.tokenDe(dueno);
    const antes = (await base.get('/gestion/dashboard', t).expect(200)).body;
    expect(antes.documentos_por_estatus).toEqual({ si: 0, por_confirmar: 2, no: 0 });
    await base.patch(ruta(c, nulo), t).expect(200);
    const despues = (await base.get('/gestion/dashboard', t).expect(200)).body;
    expect(despues.documentos_por_estatus).toEqual({ si: 1, por_confirmar: 1, no: 0 });
    expect(despues.total_documentos_pendientes).toBe(1);
    await base.prisma.documentos_clientes.deleteMany({ where: { cliente_id: c } });
  });
});
