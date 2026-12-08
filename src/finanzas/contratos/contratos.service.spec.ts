import { ContratosService } from './contratos.service';

const advisorId = '0ffac71e-e568-450c-8578-d4656a520047';
const anotherAdvisorId = 'db0cbb62-a8ef-4587-8c28-1f3aaf63b20a';
const contractId = 'caf2c963-4531-4998-80d8-655cb904d192';
const customerId = 'e96a633b-2a1e-43c4-a870-ea67de1fb4cd';

describe('ContratosService advisor policy', () => {
  let service: ContratosService;
  let prisma: Record<string, any>;
  let tx: Record<string, any>;
  let contract: Record<string, any>;

  beforeEach(() => {
    contract = {
      id: contractId,
      asesor_id: advisorId,
      observaciones: null,
    };
    tx = {
      $executeRaw: jest.fn(async () => 1),
      $queryRaw: jest.fn(async (query: { strings: string[] }) => {
        const sql = query.strings.join('');
        if (sql.includes('FOR UPDATE')) return [{ id: customerId, pausado: false }];
        if (sql.includes('clock_timestamp')) return [{ instante: new Date('2026-11-09T12:00:00Z'), anio: 2026 }];
        if (sql.includes('INSERT INTO')) return [{ ultimo: 1n }];
        return [];
      }),
      clientes: { findUnique: jest.fn(async () => ({ id: customerId })) },
      servicios: { findUnique: jest.fn(async () => ({ id: 1, codigo_folio: 'APD' })) },
      estados_contratos: { findUnique: jest.fn(async () => ({ id: 1, nombre: 'Activo' })) },
      usuarios: {
        findUnique: jest.fn(async ({ where }: any) => ({
          id: where.id,
          activo: true,
          roles: { nombre: 'asesor' },
        })),
      },
      contratos: {
        findFirst: jest.fn(async () => null),
        create: jest.fn(async ({ data }: any) => ({ ...contract, ...data })),
      },
    };
    prisma = {
      $queryRaw: jest.fn(async (query:any) => (Array.isArray(query)?query.join(''):query.strings.join('')).includes('AS ready') ? [{ready:true}] : []),
      $transaction: jest.fn(async (callback: (transaction: any) => unknown) =>
        callback(tx),
      ),
      contratos: {
        findMany: jest.fn(async () => [contract]),
        count: jest.fn(async () => 1),
        findFirst: jest.fn(async ({ where }: any) =>
          where.id === contractId && where.asesor_id === advisorId
            ? contract
            : null,
        ),
        updateMany: jest.fn(async ({ where, data }: any) => {
          expect(where).toEqual({ id: contractId, asesor_id: advisorId });
          Object.assign(contract, data);
          return { count: 1 };
        }),
      },
    };
    service = new ContratosService(prisma as any);
  });

  it('restricts creation options by semantic state name without excluding historical reads', async () => {
    prisma.servicios = { findMany: jest.fn().mockResolvedValue([]) };
    prisma.tipos_venta = { findMany: jest.fn().mockResolvedValue([]) };
    prisma.estados_contratos = { findMany: jest.fn(async ({ where }) =>
      [{ id: 901, nombre: 'Activo' }, { id: 902, nombre: 'Finalizado' },
       { id: 903, nombre: 'Cancelado' }, { id: 904, nombre: 'Borrador' }]
        .filter((state) => where.nombre.in.includes(state.nombre))) };
    const result = await service.options({ id: advisorId, activo: true, roles: { nombre: 'asesor' } });
    expect(result.estados.map((state) => state.nombre)).toEqual(['Activo', 'Finalizado', 'Cancelado']);
    expect(prisma.estados_contratos.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { nombre: { in: ['Activo', 'Finalizado', 'Cancelado'] } },
    }));
  });

  it('uses the authenticated advisor as owner and rejects a supplied owner', async () => {
    const result = await service.create(
      {
        monto_total_pactado: '1000.00', cliente_id: customerId,
        servicio_id: 1,
        folio: 'UNIT-001',
        fecha_contrato: new Date('2026-11-09'),
        estado_contrato_id: 1,
      } as any,
      { id: advisorId, activo: true, roles: { nombre: 'asesor' } },
    );

    expect(result.asesor_id).toBe(advisorId);
    expect(tx.contratos.create.mock.calls[0][0].data.asesor_id).toBe(advisorId);
    await expect(
      service.create(
        {
          monto_total_pactado: '1000.00', cliente_id: customerId,
          servicio_id: 1,
          asesor_id: anotherAdvisorId,
          folio: 'UNIT-002',
          fecha_contrato: new Date('2026-11-09'),
          estado_contrato_id: 1,
        } as any,
        { id: advisorId, activo: true, roles: { nombre: 'asesor' } },
      ),
    ).rejects.toThrow('asesor_id no se acepta');
  });

  it.each([
    ['M10', {monto_mensual:'1200.50',periodo_contrato:'12 meses'}, 'seguimiento_m10'],
    ['M40', {monto_mensual:'1500.25',salario_diario:'300.00',periodo_contrato:'6 meses',fecha_fin:new Date('2027-05-09')}, 'seguimiento_m40'],
    ['M40R', {salario_diario:'300.00'}, 'seguimiento_m40_retroactiva'],
  ])('persists explicit %s conditions inside contract creation without scheduling payments', async (code, conditions, relation) => {
    tx.servicios.findUnique.mockResolvedValueOnce({id:1,codigo_folio:code});
    await service.create({monto_total_pactado:'1000.00',cliente_id:customerId,servicio_id:1,fecha_contrato:new Date('2026-11-09'),estado_contrato_id:1,...conditions} as any, {id:advisorId,activo:true,roles:{nombre:'asesor'}});
    const data = tx.contratos.create.mock.calls[0][0].data;
    expect(data[relation].create).toMatchObject(code === 'M40' ? {cantidad_meses:6,salario_diario:'300.00',monto_mensual:'1500.25'} : conditions);
    expect(data.pagos_programados).toBeUndefined();
    expect(data.comisiones).toBeUndefined();
  });

  it('rejects incompatible APD financial fields before saving the contract', async () => {
    await expect(service.create({monto_total_pactado:'1000.00',cliente_id:customerId,servicio_id:1,fecha_contrato:new Date('2026-11-09'),estado_contrato_id:1,salario_diario:'300.00'} as any,{id:advisorId,activo:true,roles:{nombre:'asesor'}})).rejects.toThrow('Salario diario no disponible');
    expect(tx.contratos.create).not.toHaveBeenCalled();
  });

  it.each(['Cambaceo','Marketing'])('stores the real APD sale type %s without generating obligations', async (name) => {
    tx.tipos_venta = {findUnique:jest.fn().mockResolvedValue({id:77,nombre:name,activo:true})};
    await service.create({monto_total_pactado:'1000.00',cliente_id:customerId,servicio_id:1,fecha_contrato:new Date('2026-11-09'),estado_contrato_id:1,tipo_venta_id:77} as any,{id:advisorId,activo:true,roles:{nombre:'asesor'}});
    expect(tx.contratos.create.mock.calls[0][0].data.seguimiento_apd).toEqual({create:{tipo_venta_id:77}});
    expect(tx.contratos.create.mock.calls[0][0].data.pagos_programados).toBeUndefined();
  });
  it.each(['M10','M40','M40R'])('rejects APD sale type on %s', async (code) => {
    tx.servicios.findUnique.mockResolvedValue({id:1,codigo_folio:code});
    await expect(service.create({monto_total_pactado:'1000.00',cliente_id:customerId,servicio_id:1,fecha_contrato:new Date('2026-11-09'),estado_contrato_id:1,tipo_venta_id:77} as any,{id:advisorId,activo:true,roles:{nombre:'asesor'}})).rejects.toThrow('solo almacena tipo de venta en APD');
    expect(tx.contratos.create).not.toHaveBeenCalled();
  });
  it('rejects inactive sale types and exposes only real authorized options', async () => {
    tx.tipos_venta = {findUnique:jest.fn().mockResolvedValue({id:77,nombre:'Marketing',activo:false})};
    await expect(service.create({monto_total_pactado:'1000.00',cliente_id:customerId,servicio_id:1,fecha_contrato:new Date('2026-11-09'),estado_contrato_id:1,tipo_venta_id:77} as any,{id:advisorId,activo:true,roles:{nombre:'asesor'}})).rejects.toThrow('Tipo de venta no disponible');
    prisma.servicios = {findMany:jest.fn().mockResolvedValue([])};
    prisma.estados_contratos = {findMany:jest.fn().mockResolvedValue([])};
    prisma.tipos_venta = {findMany:jest.fn().mockResolvedValue([])};
    expect((await service.options({id:advisorId,activo:true,roles:{nombre:'asesor'}})).tipos_venta).toEqual([]);
    await expect(service.options({id:advisorId,activo:false,roles:{nombre:'asesor'}})).rejects.toMatchObject({status:403});
    await expect(service.options({id:advisorId,activo:true,roles:{nombre:'auxiliar administrativo'}})).rejects.toMatchObject({status:403});
  });
  it.each(['APD', 'M40R', 'M10', 'M40'])(
    'creates %s without an agreed price or document schema',
    async (code) => {
      service = new ContratosService(prisma as any, {
        capabilities: jest.fn().mockRejectedValue(new Error('document schema pending')),
      } as any);
      tx.servicios.findUnique.mockResolvedValue({ id: 1, codigo_folio: code });
      const result = await service.create({
        cliente_id: customerId,
        servicio_id: 1,
        fecha_contrato: new Date('2026-11-09'),
        estado_contrato_id: 1,
        ...(['M10','M40'].includes(code) ? { periodo_contrato: '12 meses' } : {}),
      }, { id: advisorId, activo: true, roles: { nombre: 'asesor' } });
      expect(result.monto_total_pactado).toBeNull();
      expect(result.fecha_termino_estimada).toEqual(
        ['M10','M40'].includes(code) ? new Date('2027-11-08') : null,
      );
      expect(tx.$executeRaw.mock.calls[0][1]).toBeNull();
      expect(tx.contratos.create).toHaveBeenCalledTimes(1);
      expect(tx.contratos.create.mock.calls[0][0].data.pagos_programados).toBeUndefined();
    },
  );

  it('rejects a service without an approved folio code', async () => {
    tx.servicios.findUnique.mockResolvedValueOnce({ id: 1, codigo_folio: null });
    await expect(service.create({
      monto_total_pactado: '1000.00', cliente_id: customerId,
      servicio_id: 1,
      fecha_contrato: new Date('2026-11-09'),
      estado_contrato_id: 1,
    } as any, { id: advisorId, activo: true, roles: { nombre: 'asesor' } }))
      .rejects.toMatchObject({ status: 409 });
    expect(tx.contratos.create).not.toHaveBeenCalled();
  });

  it.each([
    ['APD', '202700001'],
    ['M10', 'M10202700001'],
    ['M40', 'M40202700001'],
    ['M40R', 'M40R202700001'],
  ])('formats %s from the PostgreSQL registration year', async (code, expected) => {
    tx.servicios.findUnique.mockResolvedValueOnce({ id: 1, codigo_folio: code });
    tx.$queryRaw.mockImplementation(async (query: { strings: string[] }) => {
      const sql = query.strings.join('');
      if (sql.includes('FOR UPDATE')) return [{ id: customerId, pausado: false }];
      if (sql.includes('clock_timestamp')) return [{ instante: new Date('2027-01-01T05:00:00Z'), anio: 2027 }];
      if (sql.includes('INSERT INTO')) return [{ ultimo: 1n }];
      return [];
    });
    const result = await service.create({
      monto_total_pactado: '1000.00', cliente_id: customerId,
      servicio_id: 1,
      fecha_contrato: new Date('2026-12-31'),
      estado_contrato_id: 1,
    } as any, { id: advisorId, activo: true, roles: { nombre: 'asesor' } });
    expect(result.folio).toBe(expected);
  });

  it('scopes list, detail, and update to contratos.asesor_id', async () => {
    const user = { id: advisorId, activo: true, roles: { nombre: 'asesor' } };
    await service.findAll({ page: 1, limit: 20 } as any, user);
    expect(prisma.contratos.findMany.mock.calls[0][0].where).toEqual({
      asesor_id: advisorId,
    });
    await service.findOne(contractId, user);
    expect(prisma.contratos.findFirst.mock.calls[0][0].where).toEqual({
      id: contractId,
      asesor_id: advisorId,
    });
    await service.update(contractId, { observaciones: 'Actualización' }, user);
    expect(prisma.contratos.updateMany.mock.calls[0][0].where).toEqual({
      id: contractId,
      asesor_id: advisorId,
    });
  });

  it('returns 404 when an advisor updates another advisor contract', async () => {
    prisma.contratos.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.update(
        contractId,
        { observaciones: 'No permitido' },
        { id: advisorId, activo: true, roles: { nombre: 'asesor' } },
      ),
    ).rejects.toMatchObject({ status: 404 });
  });
  it.each(['M10','M40'])('persists the %s price and estimated term in the existing transaction',async(code)=>{
    tx.servicios.findUnique.mockResolvedValue({id:1,codigo_folio:code});
    const result=await service.create({cliente_id:customerId,servicio_id:1,estado_contrato_id:1,fecha_contrato:new Date('2027-01-15'),periodo_contrato:'12 meses',plazo_indefinido:false,fecha_termino_estimada:'2028-02-15',monto_total_pactado:'12000.25'} as any,{id:advisorId,activo:true,roles:{nombre:'asesor'}});
    expect(result.fecha_termino_estimada).toEqual(new Date('2028-02-15'));
    expect(result.monto_total_pactado!.toFixed(2)).toBe('12000.25');
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.contratos.create.mock.calls[0][0].data.pagos_programados).toBeUndefined();
  });
  it('blocks creation on an uninstalled schema before reserving folios or writing',async()=>{
    prisma.$queryRaw.mockResolvedValueOnce([{ready:false}]);
    await expect(service.create({cliente_id:customerId,servicio_id:1,monto_total_pactado:'1000.00'} as any,{id:advisorId,activo:true,roles:{nombre:'asesor'}})).rejects.toMatchObject({status:503});
    expect(prisma.$transaction).not.toHaveBeenCalled();expect(tx.$executeRaw).not.toHaveBeenCalled();
  });
  it.each(['administrador','administrador financiero'])('provides only administrative advisor labels for %s',async(role)=>{
    prisma.servicios={findMany:jest.fn().mockResolvedValue([])};prisma.estados_contratos={findMany:jest.fn().mockResolvedValue([])};prisma.tipos_venta={findMany:jest.fn().mockResolvedValue([])};
    prisma.usuarios={findMany:jest.fn().mockResolvedValue([{id:advisorId,nombre:'Asesor'}])};
    expect((await service.options({id:anotherAdvisorId,activo:true,roles:{nombre:role}})).asesores).toEqual([{id:advisorId,nombre:'Asesor'}]);
    expect(prisma.usuarios.findMany.mock.calls[0][0].select).not.toHaveProperty('correo_electronico');
  });

});
