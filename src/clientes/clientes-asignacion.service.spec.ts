import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { ClientesService } from './clientes.service';

const customer = '91ef1a6e-2496-44d2-a52f-1d5f096c4087';
const advisorId = '20c3217f-af16-4b74-89c1-3beed3581427';
const nextAdvisor = '30c3217f-af16-4b74-89c1-3beed3581427';
const actor = (role: string) => ({ id: advisorId, roles: { nombre: role } });

describe('Asignación local de Clientes', () => {
  let tx: any;
  let prisma: any;
  let service: ClientesService;
  beforeEach(() => {
    tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ asesor_id: advisorId }]),
      contratos: { findFirst: jest.fn().mockResolvedValue(null) },
      usuarios: { findUnique: jest.fn().mockResolvedValue({ activo:true, roles:{nombre:'asesor'} }) },
      clientes: { updateMany: jest.fn().mockResolvedValue({count:1}), create:jest.fn().mockResolvedValue({id:customer}) },
    };
    prisma = {
      $transaction:jest.fn(async (fn: (db: any) => unknown) => fn(tx)),
      usuarios:{
        findUnique:jest.fn(),
        findMany:jest.fn().mockResolvedValue([]),
      },
      clientes:{
        findUnique:jest.fn().mockResolvedValue({id:customer}),
        findMany:jest.fn().mockResolvedValue([]),
        count:jest.fn().mockResolvedValue(0),
      },
    };
    service = new ClientesService(prisma);
  });

  it.each(['administrador','administrador financiero'])('permite alta con asesor y edición completa para %s', async role => {
    prisma.usuarios.findUnique.mockResolvedValue({activo:true,roles:{nombre:role}});
    await service.create({nombre:'Alta',apellido_paterno:'Prueba',asesor_id:nextAdvisor},actor(role));
    expect(tx.clientes.create).toHaveBeenCalledWith(expect.objectContaining({
      data:expect.objectContaining({asesor_id:nextAdvisor}),
    }));
    await service.update(customer,{nombre:'Cambio',domicilio:'Dirección',asesor_id:nextAdvisor},actor(role));
    expect(tx.clientes.updateMany).toHaveBeenCalledWith({
      where:{id:customer},data:{nombre:'Cambio',domicilio:'Dirección',asesor_id:nextAdvisor},
    });
  });

  it.each(['administrador','administrador financiero'])('permite asignación inicial y retirada sin contratos para %s', async role => {
    tx.$queryRaw.mockResolvedValue([{asesor_id:null}]);
    await service.setAdvisor(customer,nextAdvisor,actor(role));
    tx.$queryRaw.mockResolvedValue([{asesor_id:advisorId}]);
    await service.setAdvisor(customer,null,actor(role));
    expect(tx.clientes.updateMany.mock.calls.map(([args]: any[])=>args.data.asesor_id)).toEqual([nextAdvisor,null]);
  });

  it.each(['Activo','Cancelado','Finalizado'])('bloquea cambios ante contrato %s en ambos endpoints', async state => {
    tx.contratos.findFirst.mockResolvedValue({id:'contrato',estado:state});
    for (const role of ['administrador','administrador financiero']) {
      for (const target of [nextAdvisor,null]) {
        await expect(service.setAdvisor(customer,target,actor(role))).rejects.toBeInstanceOf(ConflictException);
        await expect(service.update(customer,{nombre:'No guardado',asesor_id:target},actor(role))).rejects.toBeInstanceOf(ConflictException);
      }
    }
    tx.$queryRaw.mockResolvedValue([{asesor_id:null}]);
    await expect(service.setAdvisor(customer,nextAdvisor,actor('administrador'))).rejects.toBeInstanceOf(ConflictException);
    expect(tx.clientes.updateMany).not.toHaveBeenCalled();
    expect(tx.contratos.findFirst).toHaveBeenCalledWith({where:{cliente_id:customer},select:{id:true}});
  });

  it('mantiene el mismo asesor al editar otros campos, incluso con contratos', async () => {
    await service.update(customer,{nombre:'Permitido',asesor_id:advisorId},actor('asesor'));
    expect(tx.contratos.findFirst).not.toHaveBeenCalled();
    expect(tx.clientes.updateMany).toHaveBeenCalledWith({where:{id:customer},data:{nombre:'Permitido'}});
  });

  it('bloquea al asesor y receptores inválidos', async () => {
    await expect(service.update(customer,{asesor_id:nextAdvisor},actor('asesor'))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.setAdvisor(customer,nextAdvisor,actor('asesor'))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.listActiveAdvisors(actor('asesor'))).rejects.toBeInstanceOf(ForbiddenException);
    for (const record of [null,{activo:false,roles:{nombre:'asesor'}},{activo:true,roles:{nombre:'administrador'}}]) {
      tx.usuarios.findUnique.mockResolvedValue(record);
      await expect(service.setAdvisor(customer,nextAdvisor,actor('administrador'))).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(tx.clientes.updateMany).not.toHaveBeenCalled();
  });

  it('lee contratos después de esperar el bloqueo de alta y rechaza sin actualizar', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release=resolve; });
    tx.$queryRaw.mockImplementation(async () => { await gate; return [{asesor_id:advisorId}]; });
    const operation = service.setAdvisor(customer,nextAdvisor,actor('administrador'));
    expect(tx.contratos.findFirst).not.toHaveBeenCalled();
    tx.contratos.findFirst.mockResolvedValue({id:'concurrente'});
    release();
    await expect(operation).rejects.toMatchObject({response:expect.objectContaining({codigo:'CLIENTE_CON_CONTRATOS'})});
    expect(tx.$queryRaw.mock.calls[0][0].sql).toContain('FOR UPDATE');
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function),{isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted});
    expect(tx.clientes.updateMany).not.toHaveBeenCalled();
  });

  it('selecciona exclusivamente nombres del asesor, CURP y todos los servicios en directorio', async () => {
    for (const role of ['administrador','administrador financiero','asesor']) {
      await service.findAll({page:1,limit:5},actor(role));
      const query = prisma.clientes.findMany.mock.calls.at(-1)[0];
      expect(query.where).toEqual(role==='asesor'?{asesor_id:advisorId}:{});
      expect(query.select).toEqual(expect.objectContaining({
        curp:true,usuarios:{select:{nombre:true,apellido_paterno:true,apellido_materno:true}},
        contratos:{select:{servicios:{select:{nombre:true}}},orderBy:[{servicio_id:'asc'},{id:'asc'}]},
      }));
    }
    await service.listActiveAdvisors(actor('administrador financiero'));
    expect(prisma.usuarios.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where:{activo:true,roles:{nombre:'asesor'}},select:{id:true,nombre:true,apellido_paterno:true,apellido_materno:true},
    }));
  });
});
