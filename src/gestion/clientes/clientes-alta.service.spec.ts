import { BadRequestException, ConflictException, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Reloj } from '../../common/fechas';
import { Prisma } from '../../generated/prisma/client';
import { ROLES_KEY } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { ClientesAltaController } from './clientes-alta.controller';
import { ClientesAltaService } from './clientes-alta.service';
import { CrearClienteF0Dto } from './dto/crear-cliente-f0.dto';

const ID = '11111111-1111-4111-8111-111111111111';
const OTRO = '22222222-2222-4222-8222-222222222222';
const CLIENTE = '44444444-4444-4444-8444-444444444444';
const usuario = (nombre?: string) => ({ id: ID, roles: nombre ? { nombre } : null });

const base = {
  nombre: 'Rosa',
  apellido_paterno: 'Ficticia',
  apellido_materno: 'Ficticia',
  referido_por: 'Una amiga',
  telefono: '9990000000',
  correo_electronico: 'rosa@example.test',
  fecha_nacimiento: '1970-05-17',
  estado_civil: 'casado',
  dependientes_economicos: 2,
  regimen_id: 1,
  ley_probable_id: 1,
  semanas_imss_reconocidas: 500,
  tiene_issste: 'no',
  afore_id: 1,
  observaciones_generales: 'Dato ficticio.',
  requiere_contadora: 'no',
  sexo: 'mujer',
  domicilio: 'Calle 1',
  estado: 'Quintana Roo',
  subdelegacion_imss_probable: 'Sub',
  cambio_afore: 'no',
  objetivo_cliente: 'pensionarse_asap',
};
const dto = (extra: object = {}) => plainToInstance(CrearClienteF0Dto, { ...base, ...extra });

function montar(opciones: { repetido?: boolean } = {}) {
  const orden: string[] = [];
  const tx = {
    $executeRaw: jest.fn().mockImplementation(() => (orden.push('bloqueo'), Promise.resolve(1))),
    clientes: {
      findFirst: jest.fn().mockImplementation(() => (orden.push('consulta'), Promise.resolve(opciones.repetido ? { id: OTRO } : null))),
      create: jest.fn().mockImplementation(({ data }) => (orden.push('insert'), Promise.resolve({ id: CLIENTE, pausado: false, ...data }))),
    },
  };
  const prisma = { $transaction: jest.fn().mockImplementation((fn: (t: typeof tx) => unknown) => fn(tx)) };
  const etapas = { asegurarEtapasDeCliente: jest.fn().mockImplementation(() => (orden.push('etapas'), Promise.resolve(16))) };
  const reloj = new Reloj();
  return { orden, tx, prisma, etapas, reloj, service: new ClientesAltaService(prisma as never, etapas as never, reloj) };
}

describe('ClientesAltaService', () => {
  it('asesor_id sale del token y el del cuerpo se descarta', async () => {
    const { service, tx } = montar();
    const r = await service.crear(usuario('asesor'), dto({ asesor_id: OTRO, fecha_ingreso: '2026-11-01' }));
    const data = tx.clientes.create.mock.calls[0][0].data;
    expect(data.asesor_id).toBe(ID);
    expect(r.asesor_id).toBe(ID);
    expect(data).not.toHaveProperty('referido_por_cliente_id');
  });

  it('en una sola transacción: bloqueo por CURP, consulta previa, INSERT y etapas (con la transacción), en ese orden', async () => {
    const { service, orden, etapas, tx, prisma } = montar();
    await service.crear(usuario('asesor'), dto({ curp: 'ABCD900515HQRXYZA1', fecha_ingreso: '2026-11-01' }));
    expect(orden).toEqual(['bloqueo', 'consulta', 'insert', 'etapas']);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(etapas.asegurarEtapasDeCliente).toHaveBeenCalledWith(CLIENTE, tx);
    expect(tx.clientes.findFirst.mock.calls[0][0].where).toEqual({ curp: { equals: 'ABCD900515HQRXYZA1', mode: 'insensitive' } });
  });

  it('una CURP repetida responde 409 y no inserta ni crea etapas', async () => {
    const { service, orden, etapas } = montar({ repetido: true });
    await expect(service.crear(usuario('asesor'), dto({ curp: 'ABCD900515HQRXYZA1' }))).rejects.toBeInstanceOf(ConflictException);
    expect(orden).toEqual(['bloqueo', 'consulta']);
    expect(etapas.asegurarEtapasDeCliente).not.toHaveBeenCalled();
  });

  it('sin CURP no hay bloqueo ni consulta de duplicados', async () => {
    const { service, orden } = montar();
    await service.crear(usuario('asesor'), dto());
    expect(orden).toEqual(['insert', 'etapas']);
  });

  it('si fallan las etapas el error sale (la transacción se revierte) y no se traduce', async () => {
    const { service, etapas } = montar();
    etapas.asegurarEtapasDeCliente.mockRejectedValue(new Error('boom'));
    await expect(service.crear(usuario('asesor'), dto())).rejects.toThrow('boom');
  });

  it('una llave foránea inexistente (P2003) responde 400; otros errores de Prisma se propagan', async () => {
    const fk = montar();
    fk.tx.clientes.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('fk', { code: 'P2003', clientVersion: 'x' }));
    await expect(fk.service.crear(usuario('asesor'), dto())).rejects.toBeInstanceOf(BadRequestException);
    const otro = montar();
    otro.tx.clientes.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('x', { code: 'P2002', clientVersion: 'x' }));
    await expect(otro.service.crear(usuario('asesor'), dto())).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
  });

  it('sin fecha_ingreso pone la de hoy en Cancún (el reloj se puede fijar); con ella respeta la enviada', async () => {
    const { service, tx, reloj } = montar();
    // 2026-11-07 03:00 UTC es todavía el 6 en Cancún (UTC-5).
    jest.spyOn(reloj, 'ahora').mockReturnValue(new Date('2026-11-07T03:00:00Z'));
    const r = await service.crear(usuario('asesor'), dto());
    expect(r.fecha_ingreso).toBe('2026-11-06');
    expect(tx.clientes.create.mock.calls[0][0].data.fecha_ingreso).toEqual(new Date('2026-11-06T00:00:00.000Z'));
    const con = await service.crear(usuario('asesor'), dto({ fecha_ingreso: '2026-01-02' }));
    expect(con.fecha_ingreso).toBe('2026-01-02');
  });

  describe('firma interna crear(usuario, dto, { tx, asesorId }) para el ETL futuro', () => {
    it('con tx trabaja dentro de esa transacción, no abre otra y le pasa la misma a las etapas', async () => {
      const { service, prisma, etapas } = montar();
      const propia = montar();
      await service.crear(usuario('asesor'), dto(), { tx: propia.tx as never });
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(propia.tx.clientes.create).toHaveBeenCalledTimes(1);
      expect(etapas.asegurarEtapasDeCliente).toHaveBeenCalledWith(CLIENTE, propia.tx);
    });

    it('con asesorId ese usuario es el asesor y no se exige el rol de asesor al usuario del llamador', async () => {
      const { service, tx } = montar();
      const r = await service.crear(usuario('administrador'), dto(), { asesorId: OTRO });
      expect(r.asesor_id).toBe(OTRO);
      expect(tx.clientes.create.mock.calls[0][0].data.asesor_id).toBe(OTRO);
    });

    it('sin asesorId solo el asesor puede crear (403 para los demás roles, sin tocar la base)', async () => {
      for (const rol of ['administrador', 'auxiliar administrativo', 'administrador financiero', undefined]) {
        const { service, prisma } = montar();
        await expect(service.crear(usuario(rol), dto())).rejects.toBeInstanceOf(ForbiddenException);
        expect(prisma.$transaction).not.toHaveBeenCalled();
      }
    });
  });
});

describe('CrearClienteF0Dto', () => {
  const errores = async (cuerpo: object) => validate(plainToInstance(CrearClienteF0Dto, cuerpo), { whitelist: true, forbidNonWhitelisted: true });

  it('el cuerpo mínimo de 22 campos (sin fecha_ingreso) es válido', async () => {
    expect(await errores(base)).toHaveLength(0);
  });

  it.each(Object.keys(base))('el campo obligatorio %s es requerido', async (campo) => {
    const { [campo]: _q, ...sin } = base as Record<string, unknown>;
    expect((await errores(sin)).map((e) => e.property)).toContain(campo);
  });

  it('la CURP se normaliza a mayúsculas y usa CURP_FORMATO (fecha válida); otra forma es inválida', async () => {
    const d = plainToInstance(CrearClienteF0Dto, { ...base, curp: ' abcd900515hqrxyza1 ' });
    expect(d.curp).toBe('ABCD900515HQRXYZA1');
    expect(await validate(d)).toHaveLength(0);
    for (const curp of ['CURP-INVALIDA', 'ABCD901315HQRXYZA1', 'ABCD900532HQRXYZA1', 'ABCD900515XQRXYZA1']) {
      expect((await errores({ ...base, curp })).map((e) => e.property)).toContain('curp');
    }
  });

  it('referido_por_cliente_id y otras columnas internas se rechazan (referido_por es solo texto)', async () => {
    for (const extra of [{ referido_por_cliente_id: OTRO }, { pausado: true }, { grupo_principal_id: 1 }]) {
      expect(await errores({ ...base, ...extra })).not.toHaveLength(0);
    }
  });

  it('acepta asesor_id (se ignora en el servicio) y fecha_ingreso opcional con formato de calendario', async () => {
    expect(await errores({ ...base, asesor_id: OTRO, fecha_ingreso: '2026-11-01' })).toHaveLength(0);
    expect(await errores({ ...base, fecha_ingreso: '2026-02-30' })).not.toHaveLength(0);
  });

  it.each([
    ['dependientes_economicos', 2147483648],
    ['dependientes_economicos', -1],
    ['regimen_id', 32768],
    ['afore_id', 0],
    ['semanas_imss_reconocidas', 1.5],
    ['estado_civil', 'otro'],
    ['fecha_nacimiento', '2999-01-01'],
    ['fecha_nacimiento', '2026-02-31'],
    ['nss', '1'.repeat(12)],
    ['rfc', 'X'.repeat(14)],
    ['ine', 'X'.repeat(19)],
  ])('rechaza %s = %s', async (campo, valor) => {
    expect((await errores({ ...base, [campo]: valor })).map((e) => e.property)).toContain(campo);
  });
});

describe('ClientesAltaController (roles)', () => {
  const guard = new RolesGuard(new Reflector());
  const contexto = (rol: string): ExecutionContext =>
    ({
      getHandler: () => ClientesAltaController.prototype.crear,
      getClass: () => ClientesAltaController,
      switchToHttp: () => ({ getRequest: () => ({ user: usuario(rol) }) }),
    }) as unknown as ExecutionContext;

  it('declara solo el rol asesor y el guard rechaza a los demás', () => {
    expect(Reflect.getMetadata(ROLES_KEY, ClientesAltaController)).toEqual(['asesor']);
    expect(guard.canActivate(contexto('asesor'))).toBe(true);
    for (const rol of ['administrador', 'auxiliar administrativo', 'administrador financiero']) {
      expect(() => guard.canActivate(contexto(rol))).toThrow(ForbiddenException);
    }
  });

  it('el controlador no recibe ni pasa el argumento interno (solo usuario y cuerpo)', async () => {
    const crear = jest.fn().mockResolvedValue({});
    const controlador = new ClientesAltaController({ crear } as never);
    await controlador.crear(usuario('asesor'), dto());
    expect(crear.mock.calls[0]).toHaveLength(2);
  });
});
