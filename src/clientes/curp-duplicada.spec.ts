import { ConflictException, BadRequestException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { ClientesService } from './clientes.service';
import { esCurpDuplicada, INDICE_CURP_NORMALIZADA, MENSAJE_CURP_DUPLICADA } from './curp-duplicada';

const conocido = (code: string, meta?: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError('x', { code, clientVersion: '7.10.1', meta });
const adaptador = (indice: string) => ({
  driverAdapterError: { name: 'DriverAdapterError', cause: { originalCode: '23505', kind: 'UniqueConstraintViolation', constraint: { index: indice }, table: 'clientes' } },
  modelName: 'clientes',
});

describe('esCurpDuplicada', () => {
  it('forma real con el adaptador pg: P2002 sin meta.target y el índice en driverAdapterError', () => {
    expect(esCurpDuplicada(conocido('P2002', adaptador(INDICE_CURP_NORMALIZADA)))).toBe(true);
  });
  it('P2002 con meta.target como texto o como lista', () => {
    expect(esCurpDuplicada(conocido('P2002', { target: INDICE_CURP_NORMALIZADA }))).toBe(true);
    expect(esCurpDuplicada(conocido('P2002', { target: [INDICE_CURP_NORMALIZADA] }))).toBe(true);
  });
  it('consulta cruda P2010 con código 23505 y el nombre en el mensaje', () => {
    expect(esCurpDuplicada(conocido('P2010', { code: '23505', message: `duplicate key value violates unique constraint "${INDICE_CURP_NORMALIZADA}"` }))).toBe(true);
  });
  it('error crudo de pg 23505 con constraint', () => {
    expect(esCurpDuplicada({ code: '23505', constraint: INDICE_CURP_NORMALIZADA })).toBe(true);
  });
  it('NO atrapa otros errores únicos ni otros códigos', () => {
    expect(esCurpDuplicada(conocido('P2002', adaptador('clientes_pkey')))).toBe(false);
    expect(esCurpDuplicada(conocido('P2002', { target: ['otra_columna'] }))).toBe(false);
    expect(esCurpDuplicada(conocido('P2002'))).toBe(false);
    expect(esCurpDuplicada(conocido('P2010', { code: '23505', message: 'violates unique constraint "otro"' }))).toBe(false);
    expect(esCurpDuplicada(conocido('P2003', adaptador(INDICE_CURP_NORMALIZADA)))).toBe(false);
    expect(esCurpDuplicada({ code: '23505', constraint: 'otro' })).toBe(false);
    expect(esCurpDuplicada({ code: '23503', constraint: INDICE_CURP_NORMALIZADA })).toBe(false);
    expect(esCurpDuplicada(new Error(INDICE_CURP_NORMALIZADA))).toBe(false);
    expect(esCurpDuplicada(null)).toBe(false);
    expect(esCurpDuplicada(undefined)).toBe(false);
  });
});

describe('ClientesService: CURP duplicada', () => {
  const asesor = { id: '20c3217f-af16-4b74-89c1-3beed3581427', roles: { nombre: 'asesor' } };
  const duplicada = () => conocido('P2002', adaptador(INDICE_CURP_NORMALIZADA));
  let prisma: Record<string, any>;
  let service: ClientesService;
  beforeEach(() => {
    prisma = {
      usuarios: { findUnique: jest.fn(async () => ({ activo: true, roles: { nombre: 'asesor' } })) },
      clientes: { create: jest.fn(), updateMany: jest.fn() },
    };
    service = new ClientesService(prisma as any);
  });

  it('create: el rechazo del índice es 409 con el mensaje', async () => {
    prisma.clientes.create.mockRejectedValueOnce(duplicada());
    const error = await service.create({ nombre: 'A', apellido_paterno: 'B', curp: 'AAAA900101HAAAAA01' } as any, asesor).catch((e) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({ statusCode: 409, message: MENSAJE_CURP_DUPLICADA });
  });
  it('update: el rechazo del índice es 409 con el mensaje', async () => {
    prisma.clientes.updateMany.mockRejectedValueOnce(duplicada());
    await expect(service.update('id', { curp: 'AAAA900101HAAAAA01' } as any, asesor)).rejects.toMatchObject({ status: 409, message: MENSAJE_CURP_DUPLICADA });
  });
  it('otro error único se relanza intacto y P2000 sigue siendo 400', async () => {
    const otro = conocido('P2002', adaptador('clientes_pkey'));
    prisma.clientes.create.mockRejectedValueOnce(otro);
    await expect(service.create({ nombre: 'A', apellido_paterno: 'B' } as any, asesor)).rejects.toBe(otro);
    prisma.clientes.create.mockRejectedValueOnce(conocido('P2000'));
    await expect(service.create({ nombre: 'A', apellido_paterno: 'B' } as any, asesor)).rejects.toBeInstanceOf(BadRequestException);
  });
});
