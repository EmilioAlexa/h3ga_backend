import { ConflictException, INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PassportModule } from '@nestjs/passport';
import request from 'supertest';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { JwtStrategy } from '../../auth/strategies/jwt.strategy';
import { PrismaService } from '../../database/prisma.service';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { ContratosController } from './contratos.controller';
import { ContratosService } from './contratos.service';

const secret = 'finanzas-contratos-test-secret-32-chars';
const ids = {
  admin: '75f88a9b-5680-4330-9fc8-474d6092ec1d',
  financial: '3918f25e-20d2-4ef8-8a2a-a3263991196c',
  advisor: '0ffac71e-e568-450c-8578-d4656a520047',
  otherAdvisor: 'db0cbb62-a8ef-4587-8c28-1f3aaf63b20a',
  inactiveAdvisor: '0f44c44a-31af-4396-b30e-64a365a352ca',
  customer: 'e96a633b-2a1e-43c4-a870-ea67de1fb4cd',
  contract: 'caf2c963-4531-4998-80d8-655cb904d192',
  otherContract: '58f338c7-e50a-417f-8681-44c74f3a215b',
};

type MockUser = {
  id: string;
  activo: boolean;
  roles: { nombre: string };
};
type MockContract = Record<string, any> & {
  id: string;
  asesor_id: string;
  observaciones: string | null;
};

describe('ContratosController (JWT and contract ownership)', () => {
  let app: INestApplication;
  let jwt: JwtService;
  let users: Map<string, MockUser>;
  let contracts: MockContract[];
  let customerPaused = false;
  let customerAdvisor: string | null = ids.advisor;
  let prisma: Record<string, any>;
  let transaction: Record<string, any>;

  const buildContract = (data: Record<string, any>, id = ids.contract) =>
    ({
      id,
      ...data,
      creado_en: new Date('2026-11-09T12:00:00.000Z'),
      clientes: {
        id: ids.customer,
        nombre: 'Cliente',
        apellido_paterno: 'Prueba',
        apellido_materno: null,
      },
      servicios: { id: 1, nombre: 'Servicio prueba' },
      usuarios: {
        id: data.asesor_id,
        nombre: 'Asesor',
        apellido_paterno: 'Prueba',
        apellido_materno: null,
      },
      estados_contratos: { id: 1, nombre: 'Activo', orden: 1 },
    }) as unknown as MockContract;

  async function tokenFor(id: string) {
    return jwt.signAsync({ sub: id });
  }

  beforeAll(async () => {
    users = new Map([
      [
        ids.admin,
        { id: ids.admin, activo: true, roles: { nombre: 'administrador' } },
      ],
      [
        ids.financial,
        {
          id: ids.financial,
          activo: true,
          roles: { nombre: 'administrador financiero' },
        },
      ],
      [
        ids.advisor,
        { id: ids.advisor, activo: true, roles: { nombre: 'asesor' } },
      ],
      [
        ids.otherAdvisor,
        { id: ids.otherAdvisor, activo: true, roles: { nombre: 'asesor' } },
      ],
      [
        ids.inactiveAdvisor,
        { id: ids.inactiveAdvisor, activo: false, roles: { nombre: 'asesor' } },
      ],
    ]);
    contracts = [];

    transaction = {
      $executeRaw: jest.fn(async () => 1),
      $queryRaw: jest.fn(async (query: { strings: string[]; values: string[] }) => {
        const sql = query.strings.join('');
        if (sql.includes('FOR UPDATE')) return query.values[0] === ids.customer
          ? [{ id: ids.customer, pausado: customerPaused, asesor_id: customerAdvisor }] : [];
        if (sql.includes('clock_timestamp')) return [{ instante: new Date('2026-11-09T12:00:00Z'), anio: 2026 }];
        if (sql.includes('INSERT INTO')) return [{ ultimo: 1n }];
        return [];
      }),
      clientes: {
        findUnique: jest.fn(async ({ where }: any) =>
          where.id === ids.customer ? { id: ids.customer } : null,
        ),
      },
      servicios: {
        findUnique: jest.fn(async ({ where }: any) =>
          where.id === 1 && where.activo === true ? { id: 1, codigo_folio: 'APD' } : null,
        ),
      },
      estados_contratos: {
        findUnique: jest.fn(async ({ where }: any) =>
          where.nombre === 'Activo' ? { id: 1, nombre: 'Activo' } : null,
        ),
      },
      usuarios: {
        findUnique: jest.fn(
          async ({ where }: any) => users.get(where.id) ?? null,
        ),
      },
      contratos: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn(async ({ where }: any) =>
          contracts.find((contract) => contract.folio === where.folio)
            ? { id: ids.contract }
            : null,
        ),
        create: jest.fn(async ({ data }: any) => {
          const contract = buildContract(data);
          contracts.push(contract);
          return contract;
        }),
      },
    };

    prisma = {
      $queryRaw: jest.fn(async (query:any) => (Array.isArray(query)?query.join(''):query.strings.join('')).includes('AS ready') ? [{ready:true}] : []),
      usuarios: {
        findUnique: jest.fn(
          async ({ where }: any) => users.get(where.id) ?? null,
        ),
      },
      modalidades_apd:{findMany:jest.fn(async()=>[])},
      pagos_programados:{findMany:jest.fn(async()=>[])},
      $transaction: jest.fn(async (callback: (tx: any) => unknown) =>
        callback(transaction),
      ),
      contratos: {
        findMany: jest.fn(async ({ where, skip, take }: any) =>
          contracts
            .filter((contract) =>
              Object.entries(where).every(([key, value]: [string, any]) => {
                if (key === 'folio')
                  return contract.folio.includes(value.contains);
                if (key === 'fecha_contrato') {
                  const date = contract.fecha_contrato.getTime();
                  return (
                    (!value.gte || date >= value.gte.getTime()) &&
                    (!value.lte || date <= value.lte.getTime())
                  );
                }
                return contract[key] === value;
              }),
            )
            .slice(skip, skip + take),
        ),
        count: jest.fn(
          async ({ where }: any) =>
            contracts.filter((contract) =>
              Object.entries(where).every(
                ([key, value]) => contract[key] === value,
              ),
            ).length,
        ),
        findFirst: jest.fn(
          async ({ where }: any) =>
            contracts.find((contract) =>
              Object.entries(where).every(
                ([key, value]) => contract[key] === value,
              ),
            ) ?? null,
        ),
        updateMany: jest.fn(async ({ where, data }: any) => {
          const contract = contracts.find((item) =>
            Object.entries(where).every(([key, value]) => item[key] === value),
          );
          if (!contract) return { count: 0 };
          Object.assign(contract, data);
          return { count: 1 };
        }),
      },
    };

    const moduleRef = await Test.createTestingModule({
      imports: [
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({ secret, signOptions: { expiresIn: '1h' } }),
      ],
      controllers: [ContratosController],
      providers: [
        ContratosService,
        JwtAuthGuard,
        JwtStrategy,
        RolesGuard,
        { provide: PrismaService, useValue: prisma },
        { provide: ConfigService, useValue: { getOrThrow: () => secret } },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    jwt = app.get(JwtService);
  });

  beforeEach(() => {
    customerPaused = false;
    customerAdvisor = ids.advisor;
    contracts = [
      buildContract(
        {
          monto_total_pactado: '1000.00', cliente_id: ids.customer,
          servicio_id: 1,
          asesor_id: ids.advisor,
          folio: 'TEST-OWN',
          fecha_contrato: new Date('2026-11-09T00:00:00.000Z'),
          estado_contrato_id: 1,
          cantidad_pagos: null,
          observaciones: null,
        },
        ids.contract,
      ),
      buildContract(
        {
          monto_total_pactado: '1000.00', cliente_id: ids.customer,
          servicio_id: 1,
          asesor_id: ids.otherAdvisor,
          folio: 'TEST-OTHER',
          fecha_contrato: new Date('2026-11-09T00:00:00.000Z'),
          estado_contrato_id: 1,
          cantidad_pagos: null,
          observaciones: null,
        },
        ids.otherContract,
      ),
    ];
    jest.clearAllMocks();
  });

  afterAll(async () => app.close());

  it.each([ids.admin, ids.financial, ids.advisor])('always creates Activo using its real catalog ID for %s', async userId => {
    transaction.estados_contratos.findUnique.mockResolvedValueOnce({id:901,nombre:'Activo'});
    const token=await tokenFor(userId);
    await request(app.getHttpServer()).post('/api/finanzas/contratos').set('Authorization',`Bearer ${token}`)
      .send({cliente_id:ids.customer,servicio_id:1,fecha_contrato:'2026-11-09',
        ...(userId===ids.advisor?{}:{asesor_id:ids.otherAdvisor})}).expect(201);
    expect(transaction.estados_contratos.findUnique).toHaveBeenLastCalledWith({where:{nombre:'Activo'},select:{id:true,nombre:true}});
    expect(transaction.contratos.create.mock.calls[0][0].data.estado_contrato_id).toBe(901);
    expect(transaction.$queryRaw.mock.calls.some(([query]:any[])=>query.sql.includes('FOR SHARE OF u, r'))).toBe(true);
  });

  it.each([106,107,108,109,110])('rejects injected state %s for all authorized roles', async stateId => {
    for(const userId of [ids.admin,ids.financial,ids.advisor]) {
      const token=await tokenFor(userId);
      await request(app.getHttpServer()).post('/api/finanzas/contratos').set('Authorization',`Bearer ${token}`)
        .send({cliente_id:ids.customer,servicio_id:1,fecha_contrato:'2026-11-09',estado_contrato_id:stateId,
          ...(userId===ids.advisor?{}:{asesor_id:ids.advisor})}).expect(400);
    }
    expect(transaction.contratos.create).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([ids.otherAdvisor,null])('rejects advisor registration for a client owned by %s', async owner => {
    customerAdvisor=owner;
    const token=await tokenFor(ids.advisor);
    await request(app.getHttpServer()).post('/api/finanzas/contratos').set('Authorization',`Bearer ${token}`)
      .send({cliente_id:ids.customer,servicio_id:1,fecha_contrato:'2026-11-09'}).expect(404);
    expect(transaction.contratos.create).not.toHaveBeenCalled();
    expect(transaction.$queryRaw.mock.calls.some(([q]:any[])=>q.sql.includes('INSERT INTO'))).toBe(false);
  });

  it.each([ids.admin, ids.financial, ids.advisor])(
    'keeps historical draft and pending states unchanged within authorized reads for %s',
    async (userId) => {
      (contracts[0] as any).estados_contratos = { id: 106, nombre: 'Borrador', orden: 1 };
      (contracts[0] as any).estado_contrato_id = 106;
      (contracts[1] as any).estados_contratos = { id: 107, nombre: 'Pendiente de aprobación', orden: 2 };
      (contracts[1] as any).estado_contrato_id = 107;
      const token = await tokenFor(userId);
      const response = await request(app.getHttpServer())
        .get('/api/finanzas/contratos')
        .set('Authorization', `Bearer ${token}`).expect(200);
      const states = response.body.data.map((c: any) => c.estados_contratos.nombre);
      expect(states).toContain('Borrador');
      expect(states.includes('Pendiente de aprobación')).toBe(userId !== ids.advisor);
      const detail = await request(app.getHttpServer())
        .get(`/api/finanzas/contratos/${ids.contract}`)
        .set('Authorization', `Bearer ${token}`).expect(200);
      expect(detail.body.estados_contratos.nombre).toBe('Borrador');
      expect(transaction.contratos.create).not.toHaveBeenCalled();
      expect(prisma.contratos.updateMany).not.toHaveBeenCalled();
    },
  );

  it('enforces followup JWT, advisor ownership and administrative catalog guards', async () => {
    const url = `/api/finanzas/contratos/${ids.contract}/seguimiento`;
    await request(app.getHttpServer()).get(url).expect(401);
    await request(app.getHttpServer()).patch(url).send({}).expect(401);
    const token = await tokenFor(ids.advisor);
    contracts.forEach(c => c.servicios.codigo_folio = 'APD');
    const read = await request(app.getHttpServer()).get(url).set('Authorization',`Bearer ${token}`).expect(200);
    expect(read.body.campos_editables).toEqual([]);
    await request(app.getHttpServer()).get(`/api/finanzas/contratos/${ids.otherContract}/seguimiento`).set('Authorization',`Bearer ${token}`).expect(404);
    await request(app.getHttpServer()).patch(url).set('Authorization',`Bearer ${token}`).send({}).expect(403);
    await request(app.getHttpServer()).get('/api/finanzas/contratos/proveedores-apd').set('Authorization',`Bearer ${token}`).expect(403);
    await request(app.getHttpServer()).post('/api/finanzas/contratos/proveedores-apd').set('Authorization',`Bearer ${token}`).send({nombre:'Proveedor prueba'}).expect(403);
  });

  it.each([ids.admin,ids.financial])('validates the followup HTTP contract for %s without real writes', async userId => {
    const token=await tokenFor(userId),url=`/api/finanzas/contratos/${ids.contract}/seguimiento`;
    const body={version:'a'.repeat(64),solicitud_id:'30000000-0000-4000-8000-000000000001',motivo:'Avance',observaciones:'Nota'};
    for(const extra of [{servicio_id:1},{tipo_venta_id:1},{monto_recurso_cliente:'1.00'},
      {monto_estimado:'-1.00'},{monto_estimado:1.25},{monto_estimado:'1.234'},{fecha_alta:'2027-02-30'},{fecha_baja:'2027-01-01T12:00:00Z'},{meses_retroactivos:-1},{proveedor_id:0}]) {
      await request(app.getHttpServer()).patch(url).set('Authorization',`Bearer ${token}`).send({...body,...extra}).expect(400);
    }
    const service=app.get(ContratosService);
    const domain=jest.spyOn(service,'updateFollowup').mockResolvedValue({contrato_id:ids.contract} as any);
    try {
      await request(app.getHttpServer()).patch(url).set('Authorization',`Bearer ${token}`).send({...body,observaciones:null,porcentaje_cobro:'0',monto_cobro_esperado:null}).expect(200);
      expect(domain).toHaveBeenCalledTimes(1);
    } finally {domain.mockRestore();}
    const catalog=jest.spyOn(service,'createProvider').mockResolvedValue({id:1,nombre:'Proveedor prueba',activo:true,version:'a'.repeat(64)} as any);
    try {
      await request(app.getHttpServer()).post('/api/finanzas/contratos/proveedores-apd').set('Authorization',`Bearer ${token}`).send({nombre:'Proveedor prueba'}).expect(201);
      await request(app.getHttpServer()).post('/api/finanzas/contratos/proveedores-apd').set('Authorization',`Bearer ${token}`).send({nombre:'Proveedor prueba',usuario_id:ids.advisor}).expect(400);
    } finally {catalog.mockRestore();}
  });

  it.each([ids.admin,ids.financial])('protects the APD modality catalog HTTP contract for %s',async userId=>{
    const url='/api/finanzas/contratos/modalidades-apd',token=await tokenFor(userId),service=app.get(ContratosService);
    await request(app.getHttpServer()).get(url).expect(401);
    const advisor=await tokenFor(ids.advisor);
    await request(app.getHttpServer()).get(url).set('Authorization',`Bearer ${advisor}`).expect(403);
    await request(app.getHttpServer()).post(url).set('Authorization',`Bearer ${advisor}`).send({nombre:'Modalidad'}).expect(403);
    await request(app.getHttpServer()).patch(url+'/1').set('Authorization',`Bearer ${advisor}`).send({version:'a'.repeat(64),activo:false}).expect(403);
    const read=jest.spyOn(service,'apdModalities').mockResolvedValue({data:[]} as any);
    const create=jest.spyOn(service,'createApdModality').mockResolvedValue({id:1,nombre:'Modalidad',activo:true} as any);
    const update=jest.spyOn(service,'updateApdModality').mockResolvedValue({id:1,nombre:'Modalidad',activo:false} as any);
    const contract=jest.spyOn(service,'findOne').mockResolvedValue({id:ids.contract} as any);
    try{
      await request(app.getHttpServer()).get(url).set('Authorization',`Bearer ${token}`).expect(200);
      expect(read).toHaveBeenCalledWith(expect.objectContaining({id:userId}));
      expect(contract).not.toHaveBeenCalled(); // Static route must not reach ParseUUIDPipe/findOne.
      for(const body of [{nombre:''},{nombre:'a'.repeat(51)},{nombre:'Modalidad',porcentaje:25},{nombre:'Modalidad',activo:false}])
        await request(app.getHttpServer()).post(url).set('Authorization',`Bearer ${token}`).send(body).expect(400);
      expect(create).not.toHaveBeenCalled();
      await request(app.getHttpServer()).post(url).set('Authorization',`Bearer ${token}`).send({nombre:'Modalidad',descripcion:null}).expect(201);
      expect(create).toHaveBeenCalledWith(expect.objectContaining({nombre:'Modalidad',descripcion:null}),expect.objectContaining({id:userId}));
      // A persistence/domain conflict is distinct from a missing route or DTO validation.
      create.mockRejectedValueOnce(new ConflictException('Ya existe una modalidad APD con ese nombre.'));
      const conflict=await request(app.getHttpServer()).post(url).set('Authorization',`Bearer ${token}`).send({nombre:'Modalidad'}).expect(409);
      expect(conflict.body.message).toContain('Ya existe');
      for(const changes of [{descripcion:'Descripción'},{activo:false},{activo:true}]) {
        await request(app.getHttpServer()).patch(url+'/1').set('Authorization',`Bearer ${token}`).send({version:'a'.repeat(64),...changes}).expect(200);
        expect(update).toHaveBeenLastCalledWith(1,expect.objectContaining(changes),expect.objectContaining({id:userId}));
      }
      expect(update).toHaveBeenCalledTimes(3);
      // modalidades_apd.id is SMALLINT; a valid contract UUID is invalid for this catalog.
      for(const id of [ids.contract,'uuid-invalido']) {
        const invalid=await request(app.getHttpServer()).patch(url+'/'+id).set('Authorization',`Bearer ${token}`).send({version:'a'.repeat(64),activo:false}).expect(400);
        expect(invalid.body.message).toContain('numeric');
      }
      await request(app.getHttpServer()).patch(url+'/1').set('Authorization',`Bearer ${token}`).send({version:'a'.repeat(64),nombre:null}).expect(400);
      expect(update).toHaveBeenCalledTimes(3);
      await request(app.getHttpServer()).get(`/api/finanzas/contratos/${ids.contract}`).set('Authorization',`Bearer ${token}`).expect(200);
      expect(contract).toHaveBeenCalledWith(ids.contract,expect.objectContaining({id:userId}));
      const invalidContract=await request(app.getHttpServer()).get('/api/finanzas/contratos/uuid-invalido').set('Authorization',`Bearer ${token}`).expect(400);
      expect(invalidContract.body.message).toContain('uuid');
      expect(contract).toHaveBeenCalledTimes(1);
      const missing=await request(app.getHttpServer()).post(url+'/ruta-inexistente').set('Authorization',`Bearer ${token}`).send({}).expect(404);
      expect(missing.body.message).toContain('Cannot POST');
      await request(app.getHttpServer()).delete(url+'/1').set('Authorization',`Bearer ${token}`).expect(404);
    }finally{read.mockRestore();create.mockRestore();update.mockRestore();contract.mockRestore();}
  });

  it.each([ids.admin,ids.financial,ids.advisor])('routes contract history with JWT and UUID validation for %s', async userId => {
    const history=jest.spyOn(app.get(ContratosService),'history').mockResolvedValue({data:[]} as any);
    try {
      const url=`/api/finanzas/contratos/${ids.contract}/historial`, token=await tokenFor(userId);
      await request(app.getHttpServer()).get(url).expect(401);
      await request(app.getHttpServer()).get(url).set('Authorization',`Bearer ${token}`).expect(200);
      expect(history).toHaveBeenCalledWith(ids.contract,expect.objectContaining({id:userId}));
      await request(app.getHttpServer()).get('/api/finanzas/contratos/invalid/historial').set('Authorization',`Bearer ${token}`).expect(400);
      expect(history).toHaveBeenCalledTimes(1);
    } finally {history.mockRestore();}
  });

  it('protects conditions endpoint by JWT, role and whitelist',async()=>{
    const body={version:'a'.repeat(64),solicitud_id:'30000000-0000-4000-8000-000000000001',motivo:'Corrección',monto_mensual:'200.00'};
    const url=`/api/finanzas/contratos/${ids.contract}/condiciones`;
    await request(app.getHttpServer()).patch(url).send(body).expect(401);
    const advisor=await tokenFor(ids.advisor);await request(app.getHttpServer()).patch(url).set('Authorization',`Bearer ${advisor}`).send(body).expect(403);
    const token=await tokenFor(ids.admin);
    for(const extra of [{monto_mensual:null},{servicio_id:1},{estado_contrato_id:108},{folio:'OTHER'},{asesor_id:ids.advisor}]){
      await request(app.getHttpServer()).patch(url).set('Authorization',`Bearer ${token}`).send({...body,...extra}).expect(400);
    }
    await request(app.getHttpServer()).patch(url).set('Authorization',`Bearer ${token}`).send(body).expect(503);
  });

  it('requires JWT for the state endpoint and denies advisor state changes', async () => {
    const body={estado:'Finalizado',solicitud_id:'30000000-0000-4000-8000-000000000001'};
    await request(app.getHttpServer()).patch(`/api/finanzas/contratos/${ids.contract}/estado`).send(body).expect(401);
    const token=await tokenFor(ids.advisor);
    await request(app.getHttpServer()).patch(`/api/finanzas/contratos/${ids.contract}/estado`).set('Authorization',`Bearer ${token}`).send(body).expect(403);
    expect(transaction.contratos.create).not.toHaveBeenCalled();
  });

  it.each([ids.admin,ids.financial])('keeps observations available while state changes await audit migration for %s',async userId=>{
    const token=await tokenFor(userId);
    await request(app.getHttpServer()).patch(`/api/finanzas/contratos/${ids.contract}/estado`).set('Authorization',`Bearer ${token}`)
      .send({estado:'Finalizado',solicitud_id:'30000000-0000-4000-8000-000000000001'}).expect(503);
    await request(app.getHttpServer()).patch(`/api/finanzas/contratos/${ids.contract}`).set('Authorization',`Bearer ${token}`)
      .send({observaciones:'Notas autorizadas'}).expect(200);
    expect(contracts[0].observaciones).toBe('Notas autorizadas');
  });

  it.each([ids.admin,ids.financial])('accepts the dedicated state HTTP contract for %s (service mocked)',async userId=>{
    const domain=jest.spyOn(app.get(ContratosService),'changeState').mockResolvedValue({id:ids.contract,estados_contratos:{nombre:'Finalizado'}} as any);
    try {
      const token=await tokenFor(userId);
      await request(app.getHttpServer()).patch(`/api/finanzas/contratos/${ids.contract}/estado`).set('Authorization',`Bearer ${token}`)
        .send({estado:'Finalizado',solicitud_id:'30000000-0000-4000-8000-000000000001'}).expect(200);
      expect(domain).toHaveBeenCalledWith(ids.contract,expect.objectContaining({estado:'Finalizado'}),expect.objectContaining({id:userId}));
    } finally {domain.mockRestore();}
  });

  it('does not allow state or financial fields through the observations PATCH',async()=>{
    const token=await tokenFor(ids.admin);
    for(const body of [{estado:'Cancelado'},{estado_contrato_id:110},{monto_mensual:'1.00'},{asesor_id:ids.otherAdvisor}]) {
      await request(app.getHttpServer()).patch(`/api/finanzas/contratos/${ids.contract}`).set('Authorization',`Bearer ${token}`).send(body).expect(400);
    }
  });

  it('requires JWT and rejects roles outside the contract policy', async () => {
    await request(app.getHttpServer())
      .post('/api/finanzas/contratos')
      .send({})
      .expect(401);

    const unauthorizedId = 'e5141cb5-8c87-43aa-806e-8ad8183be203';
    users.set(unauthorizedId, {
      id: unauthorizedId,
      activo: true,
      roles: { nombre: 'capturista' },
    });
    const token = await tokenFor(unauthorizedId);
    await request(app.getHttpServer())
      .post('/api/finanzas/contratos')
      .set('Authorization', `Bearer ${token}`)
      .send({})
      .expect(403);

    const inactiveToken = await tokenFor(ids.inactiveAdvisor);
    await request(app.getHttpServer())
      .get('/api/finanzas/contratos')
      .set('Authorization', `Bearer ${inactiveToken}`)
      .expect(401);
  });

  it('lets an advisor create without asesor_id and assigns the authenticated UUID', async () => {
    const token = await tokenFor(ids.advisor);
    const response = await request(app.getHttpServer())
      .post('/api/finanzas/contratos')
      .set('Authorization', `Bearer ${token}`)
      .send({
        cliente_id: ids.customer,
        servicio_id: 1,
        fecha_contrato: '2026-11-09',
        })
      .expect(201);

    expect(response.body.asesor_id).toBe(ids.advisor);
    expect(response.body.monto_total_pactado).toBeNull();
    expect(transaction.contratos.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ asesor_id: ids.advisor }),
      }),
    );
    expect(transaction.usuarios.findUnique).toHaveBeenCalledWith(expect.objectContaining({where:{id:ids.advisor}}));
  });

  it('rechaza un folio enviado por el cliente y lo genera sin ese campo', async () => {
    const token = await tokenFor(ids.advisor);
    const body = {
      monto_total_pactado: '1000.00', cliente_id: ids.customer,
      servicio_id: 1,
      fecha_contrato: '2026-11-09',
      };
    await request(app.getHttpServer())
      .post('/api/finanzas/contratos')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...body, folio: 'MANUAL-001' })
      .expect(400);
    await request(app.getHttpServer())
      .post('/api/finanzas/contratos')
      .set('Authorization', `Bearer ${token}`)
      .send(body)
      .expect(201);
    expect(transaction.contratos.create.mock.calls[0][0].data.folio).toBe('2026000001');
  });

  it('rechaza contratos de cliente pausado y permite crearlos tras reactivar', async () => {
    const token = await tokenFor(ids.advisor);
    const body = {
      monto_total_pactado: '1000.00', cliente_id: ids.customer,
      servicio_id: 1,
      fecha_contrato: '2026-11-09',
      };
    customerPaused = true;
    await request(app.getHttpServer())
      .post('/api/finanzas/contratos')
      .set('Authorization', `Bearer ${token}`)
      .send(body)
      .expect(409);
    expect(transaction.contratos.create).not.toHaveBeenCalled();
    customerPaused = false;
    await request(app.getHttpServer())
      .post('/api/finanzas/contratos')
      .set('Authorization', `Bearer ${token}`)
      .send(body)
      .expect(201);
    expect(transaction.$queryRaw).toHaveBeenCalledTimes(6);
    expect(transaction.$queryRaw.mock.calls[0][0].sql).toContain('FOR UPDATE');
  });

  it('rejects advisor_id from an advisor and rejects unknown properties', async () => {
    const token = await tokenFor(ids.advisor);
    const body = {
      monto_total_pactado: '1000.00', cliente_id: ids.customer,
      servicio_id: 1,
      asesor_id: ids.otherAdvisor,
      fecha_contrato: '2026-11-09',
      };
    await request(app.getHttpServer())
      .post('/api/finanzas/contratos')
      .set('Authorization', `Bearer ${token}`)
      .send(body)
      .expect(400);

    const { asesor_id: _advisorId, ...safeBody } = body;
    await request(app.getHttpServer())
      .post('/api/finanzas/contratos')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...safeBody, relation_id: ids.otherAdvisor })
      .expect(400);
    expect(transaction.contratos.create).not.toHaveBeenCalled();
  });

  it.each([
    ['administrador', ids.admin],
    ['administrador financiero', ids.financial],
  ])(
    '%s can register and explicitly assign a valid advisor',
    async (_role, userId) => {
      const token = await tokenFor(userId);
      const response = await request(app.getHttpServer())
        .post('/api/finanzas/contratos')
        .set('Authorization', `Bearer ${token}`)
        .send({
          monto_total_pactado: '1000.00', cliente_id: ids.customer,
          servicio_id: 1,
          asesor_id: ids.otherAdvisor,
          fecha_contrato: '2026-11-09',
          })
        .expect(201);
      expect(response.body.asesor_id).toBe(ids.otherAdvisor);
      expect(transaction.usuarios.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: ids.otherAdvisor } }),
      );
    },
  );

  it.each([
    ['missing', 'ffffffff-ffff-4fff-8fff-ffffffffffff'],
    ['inactive', ids.inactiveAdvisor],
    ['non-advisor', ids.admin],
  ])(
    'rejects an %s advisor assignment from administration',
    async (_case, advisorId) => {
      for (const userId of [ids.admin, ids.financial]) {
        const token = await tokenFor(userId);
        await request(app.getHttpServer())
          .post('/api/finanzas/contratos')
          .set('Authorization', `Bearer ${token}`)
          .send({
            monto_total_pactado: '1000.00', cliente_id: ids.customer,
            servicio_id: 1,
            asesor_id: advisorId,
            fecha_contrato: '2026-11-09',
            })
          .expect(400);
      }
    },
  );

  it('requires an advisor selection for administrative registration', async () => {
    const token = await tokenFor(ids.admin);
    await request(app.getHttpServer())
      .post('/api/finanzas/contratos')
      .set('Authorization', `Bearer ${token}`)
      .send({
        monto_total_pactado: '1000.00', cliente_id: ids.customer,
        servicio_id: 1,
        fecha_contrato: '2026-11-09',
        })
      .expect(400);
  });

  it('returns controlled errors for invalid customer, service, and state references', async () => {
    const token = await tokenFor(ids.advisor);
    const body = {
      monto_total_pactado: '1000.00', cliente_id: ids.customer,
      servicio_id: 1,
      fecha_contrato: '2026-11-09',
      };
    for (const invalidBody of [
      { ...body, cliente_id: 'ffffffff-ffff-4fff-8fff-ffffffffffff' },
      { ...body, servicio_id: 99 },
      { ...body, estado_contrato_id: 99 },
    ]) {
      await request(app.getHttpServer())
        .post('/api/finanzas/contratos')
        .set('Authorization', `Bearer ${token}`)
        .send(invalidBody)
        .expect(400);
    }
  });

  it('scopes advisor listing and hides other advisors contracts by ID', async () => {
    const token = await tokenFor(ids.advisor);
    const listing = await request(app.getHttpServer())
      .get(`/api/finanzas/contratos?asesor_id=${ids.otherAdvisor}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(listing.body.data.map((item: any) => item.asesor_id)).toEqual([
      ids.advisor,
    ]);
    expect(prisma.contratos.findMany.mock.calls[0][0].where.asesor_id).toBe(
      ids.advisor,
    );

    await request(app.getHttpServer())
      .get(`/api/finanzas/contratos/${ids.otherContract}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
    await request(app.getHttpServer())
      .get(`/api/finanzas/contratos/${ids.contract}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
  });

  it('lets an advisor update only their own observations', async () => {
    const token = await tokenFor(ids.advisor);
    await request(app.getHttpServer())
      .patch(`/api/finanzas/contratos/${ids.contract}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ observaciones: 'Actualizadas por asesor' })
      .expect(200);
    expect(contracts[0].observaciones).toBe('Actualizadas por asesor');
    expect(prisma.contratos.updateMany.mock.calls[0][0].where).toEqual({
      id: ids.contract,
      asesor_id: ids.advisor,
    });

    await request(app.getHttpServer())
      .patch(`/api/finanzas/contratos/${ids.otherContract}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ observaciones: 'No permitido' })
      .expect(404);
    expect(contracts[1].observaciones).toBeNull();
  });

  it('keeps administrative reads and observation updates available', async () => {
    const token = await tokenFor(ids.financial);
    await request(app.getHttpServer())
      .patch(`/api/finanzas/contratos/${ids.otherContract}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ observaciones: 'Revisión financiera' })
      .expect(200);
    expect(contracts[1].observaciones).toBe('Revisión financiera');
  });
});
