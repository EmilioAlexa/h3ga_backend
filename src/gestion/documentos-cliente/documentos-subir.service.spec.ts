import { BadRequestException, ConflictException, ExecutionContext, ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ROLES_KEY } from '../../roles/decorators/roles.decorator';
import { RolesGuard } from '../../roles/guards/roles.guard';
import { DocumentosSubirController } from './documentos-subir.controller';
import { ArchivoSubido, DocumentosSubirService, LIMPIEZA_NO_CONFIRMADA, REEMPLAZO_BLOQUEADO } from './documentos-subir.service';
import { TIPO_FUERA_DE_CATALOGO } from './folio-documento';
import { SubirDocumentoDto } from './dto/subir-documento.dto';
import { limpiarNombre, TAMANO_MAXIMO, TIPOS_DOCUMENTO_UNICOS, validarArchivo } from './reglas-archivo';

const ID = '11111111-1111-4111-8111-111111111111';
const CLIENTE = '44444444-4444-4444-8444-444444444444';
const usuario = (nombre?: string) => ({ id: ID, roles: nombre ? { nombre } : null });
const PDF = Buffer.from('%PDF-1.4\nficticio\n');
const archivo = (extra: Partial<ArchivoSubido> = {}): ArchivoSubido => ({ buffer: PDF, originalname: 'acta.pdf', mimetype: 'application/pdf', size: PDF.length, ...extra });
const dto = (tipo = 13, extra: Partial<SubirDocumentoDto> = {}): SubirDocumentoDto => ({ tipo_documento_id: tipo, ...extra });

interface Opciones {
  acceso?: { id: string; pausado: boolean } | null;
  tipo?: { id: number; nombre: string } | null;
  vigentes?: Array<{ id: string; archivo_path: string; estatus: 'si' | 'no' | 'por_confirmar' | null; _count: { envios_documento: number; serviciosComplementariosDocumentos: number } }>;
  pausadoEnBloqueo?: boolean;
  falla?: Error;
  quedaArchivo?: boolean;
  falloAlLeer?: Error;
}

function montar(o: Opciones = {}) {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ pausado: o.pausadoEnBloqueo ?? false }]),
    $executeRaw: jest.fn().mockResolvedValue(0),
    documentos_clientes: {
      findMany: jest.fn().mockResolvedValue(o.vigentes ?? []),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      // Como Prisma con `select`: solo devuelve las columnas pedidas (así no sale archivo_path).
      create: jest.fn().mockImplementation(async ({ data, select }: { data: Record<string, unknown>; select: Record<string, boolean> }) => {
        if (o.falla) throw o.falla;
        const fila: Record<string, unknown> = { id: 'nuevo', ...data, fecha_carga: new Date(), etapa_tramite_id: null };
        return Object.fromEntries(Object.keys(select).filter((k) => select[k]).map((k) => [k, fila[k]]));
      }),
    },
  };
  const prisma = {
    clientes: { findFirst: jest.fn().mockResolvedValue(o.acceso === undefined ? { id: CLIENTE, pausado: false } : o.acceso) },
    tipo_documento: { findFirst: jest.fn().mockResolvedValue(o.tipo === undefined ? { id: 13, nombre: 'Recibos de nómina / talones de pago/hojas liquidación-finiquito' } : o.tipo) },
    $transaction: jest.fn().mockImplementation((fn: (t: unknown) => unknown) => fn(tx)),
  };
  const storage = {
    save: jest.fn().mockResolvedValue('11111111-aaaa-4aaa-8aaa-111111111111.pdf'),
    remove: jest.fn().mockResolvedValue(undefined),
    get: jest.fn().mockImplementation(async () => {
      if (o.falloAlLeer) throw o.falloAlLeer;
      if (o.quedaArchivo) return { stream: { destroy: jest.fn() }, buffer: PDF };
      throw new NotFoundException('Archivo no encontrado');
    }),
  };
  return { prisma, tx, storage, service: new DocumentosSubirService(prisma as never, storage as never, { ahora: () => new Date('2026-12-14T18:00:00Z') } as never) };
}
const vigente = (extra: Partial<NonNullable<Opciones['vigentes']>[number]> = {}) => ({ id: 'viejo', archivo_path: 'viejo.pdf', estatus: 'por_confirmar' as const, _count: { envios_documento: 0, serviciosComplementariosDocumentos: 0 }, ...extra });

describe('reglas de archivo', () => {
  it('acepta PDF, JPG y PNG con su firma y devuelve la extensión', () => {
    expect(validarArchivo({ buffer: PDF, mimetype: 'application/pdf', size: PDF.length })).toEqual({ extension: 'pdf' });
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]);
    expect(validarArchivo({ buffer: jpg, mimetype: 'image/jpeg', size: jpg.length })).toEqual({ extension: 'jpg' });
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('x')]);
    expect(validarArchivo({ buffer: png, mimetype: 'image/png', size: png.length })).toEqual({ extension: 'png' });
  });
  it('rechaza tipos no permitidos, vacíos, mayores de 10 MB y firmas que no coinciden con el tipo declarado', () => {
    expect(validarArchivo({ buffer: PDF, mimetype: 'text/plain', size: 3 })).toEqual({ error: 'Solo se aceptan archivos PDF, JPG o PNG.' });
    expect(validarArchivo({ buffer: PDF, mimetype: 'application/msword', size: 3 })).toHaveProperty('error');
    expect(validarArchivo({ buffer: Buffer.alloc(0), mimetype: 'application/pdf', size: 0 })).toEqual({ error: 'El archivo está vacío.' });
    expect(validarArchivo({ buffer: PDF, mimetype: 'application/pdf', size: TAMANO_MAXIMO + 1 })).toEqual({ error: 'El archivo supera el máximo de 10 MB.' });
    expect(validarArchivo({ buffer: PDF, mimetype: 'application/pdf', size: TAMANO_MAXIMO })).toEqual({ extension: 'pdf' });
    for (const [buffer, mimetype] of [[PDF, 'image/png'], [PDF, 'image/jpeg'], [Buffer.from([0xff, 0xd8, 0xff]), 'application/pdf'], [Buffer.from('%PDF'), 'application/pdf'], [Buffer.from([0x89, 0x50, 0x4e, 0x47]), 'image/png'], [Buffer.from([0xff, 0xd8]), 'image/jpeg']] as const) {
      expect({ mimetype, error: validarArchivo({ buffer: Buffer.from(buffer), mimetype, size: buffer.length }) }).toEqual({ mimetype, error: { error: 'El contenido del archivo no corresponde al tipo indicado.' } });
    }
  });
  it('los seis tipos únicos son los de Isaac', () => {
    expect([...TIPOS_DOCUMENTO_UNICOS]).toEqual(['Acta de nacimiento certificada', 'CURP actualizada', 'Identificación oficial vigente (INE)', 'Comprobante de domicilio reciente', 'RFC / constancia de situación fiscal', 'Constancia de semanas cotizadas IMSS']);
  });
  it('limpiarNombre: recupera el UTF-8 que multer entrega como latin1 (sin mojibake) y deja intacto un nombre ya correcto', () => {
    const comoLlega = (texto: string) => Buffer.from(texto, 'utf8').toString('latin1');
    expect(comoLlega('Acta ñandú.pdf')).not.toBe('Acta ñandú.pdf');
    expect(limpiarNombre(comoLlega('Acta ñandú.pdf'), 'pdf')).toBe('Acta ñandú.pdf');
    expect(limpiarNombre(comoLlega('Constancia – año ✓.pdf'), 'pdf')).toBe('Constancia – año ✓.pdf');
    expect(limpiarNombre('Acta simple.pdf', 'pdf')).toBe('Acta simple.pdf');
    expect(limpiarNombre('Sólo latin1 ñ.pdf', 'pdf')).toBe('Sólo latin1 ñ.pdf'); // ya decodificado: no se convierte dos veces
  });
  it('limpiarNombre: quita rutas y caracteres de control, recorta a 200 y usa un nombre por omisión', () => {
    expect(limpiarNombre('C:\\Users\\yo\\acta.pdf', 'pdf')).toBe('acta.pdf');
    expect(limpiarNombre('../../etc/passwd', 'pdf')).toBe('passwd');
    expect(limpiarNombre('con\tcontrol\u0001\u007f.pdf', 'pdf')).toBe('concontrol.pdf');
    expect(limpiarNombre('a'.repeat(300), 'pdf')).toHaveLength(200);
    for (const vacio of ['', '   ', '.', '..', '/', 'a/..', '\\\u0001']) expect({ vacio, nombre: limpiarNombre(vacio, 'png') }).toEqual({ vacio, nombre: 'archivo.png' });
  });
});

describe('DocumentosSubirService', () => {
  const u = usuario('asesor');

  it('cliente ajeno 404 y administrador o financiero 403, sin guardar nada', async () => {
    const ajeno = montar({ acceso: null });
    await expect(ajeno.service.subir(u, CLIENTE, dto(), archivo())).rejects.toBeInstanceOf(NotFoundException);
    for (const rol of ['administrador', 'administrador financiero', 'supervisor']) {
      const m = montar();
      await expect(m.service.subir(usuario(rol), CLIENTE, dto(), archivo())).rejects.toBeInstanceOf(ForbiddenException);
      expect(m.storage.save).not.toHaveBeenCalled();
    }
    expect(ajeno.storage.save).not.toHaveBeenCalled();
  });

  it('cliente pausado: 409 antes de guardar; tipo inexistente y archivo inválido: 400 antes de guardar', async () => {
    const pausado = montar({ acceso: { id: CLIENTE, pausado: true } });
    await expect(pausado.service.subir(u, CLIENTE, dto(), archivo())).rejects.toBeInstanceOf(ConflictException);
    expect(pausado.storage.save).not.toHaveBeenCalled();
    const sinTipo = montar({ tipo: null });
    await expect(sinTipo.service.subir(u, CLIENTE, dto(999), archivo())).rejects.toMatchObject({ message: TIPO_FUERA_DE_CATALOGO });
    const invalido = montar();
    await expect(invalido.service.subir(u, CLIENTE, dto(), archivo({ mimetype: 'text/plain' }))).rejects.toBeInstanceOf(BadRequestException);
    await expect(invalido.service.subir(u, CLIENTE, dto(), archivo({ buffer: Buffer.from('no es pdf') }))).rejects.toBeInstanceOf(BadRequestException);
    expect(sinTipo.storage.save).not.toHaveBeenCalled();
    expect(invalido.storage.save).not.toHaveBeenCalled();
  });

  it('crea por_confirmar con el usuario, el nombre saneado y los opcionales; el archivo se guarda con el almacenamiento de gestión documental', async () => {
    const { service, tx, storage } = montar();
    const r = await service.subir(u, CLIENTE, dto(13, { numero_referencia: 'R-1', observaciones: 'obs' }), archivo({ originalname: Buffer.from('Recibo ñ.pdf', 'utf8').toString('latin1') }));
    expect(storage.save).toHaveBeenCalledTimes(1);
    expect(tx.documentos_clientes.create.mock.calls[0][0].data).toEqual({ cliente_id: CLIENTE, tipo_documento_id: 13, archivo_path: '11111111-aaaa-4aaa-8aaa-111111111111.pdf', nombre_archivo_original: 'Recibo ñ.pdf', mime_type: 'application/pdf', estatus: 'por_confirmar', numero_referencia: '26-12-001', observaciones: 'obs', subido_por: ID }); // el R-1 del cliente se ignora: el folio es del servidor
    expect(r).toMatchObject({ estatus: 'por_confirmar', general: true });
    expect(JSON.stringify(r)).not.toContain('archivo_path');
    expect(tx.$executeRaw).toHaveBeenCalledTimes(2); // el bloqueo advisory por cliente y tipo y el del folio del año
  });

  it('un tipo que se acumula no consulta ni borra al vigente; uno único lo reemplaza y borra su archivo ya confirmada la transacción', async () => {
    const acumula = montar({ vigentes: [vigente()] });
    await acumula.service.subir(u, CLIENTE, dto(13), archivo());
    expect(acumula.tx.documentos_clientes.findMany).not.toHaveBeenCalled();
    expect(acumula.tx.documentos_clientes.deleteMany).not.toHaveBeenCalled();
    const unico = montar({ tipo: { id: 2, nombre: 'CURP actualizada' }, vigentes: [vigente({ id: 'a', archivo_path: 'a.pdf' }), vigente({ id: 'b', archivo_path: 'b.pdf', estatus: null })] });
    await unico.service.subir(u, CLIENTE, dto(2), archivo());
    expect(unico.tx.documentos_clientes.findMany.mock.calls[0][0].where).toEqual({ cliente_id: CLIENTE, tipo_documento_id: 2, etapa_tramite_id: null, eliminado_en: null });
    expect(unico.tx.documentos_clientes.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['a', 'b'] } } });
    expect(unico.storage.remove.mock.calls.map((c) => c[0]).sort()).toEqual(['a.pdf', 'b.pdf']);
  });

  it('un vigente confirmado o referenciado no se reemplaza: 409, no borra nada y limpia el archivo nuevo', async () => {
    for (const bloqueante of [vigente({ estatus: 'si' }), vigente({ _count: { envios_documento: 1, serviciosComplementariosDocumentos: 0 } }), vigente({ _count: { envios_documento: 0, serviciosComplementariosDocumentos: 2 } })]) {
      const m = montar({ tipo: { id: 3, nombre: 'Identificación oficial vigente (INE)' }, vigentes: [vigente({ id: 'libre' }), bloqueante] });
      await expect(m.service.subir(u, CLIENTE, dto(3), archivo())).rejects.toMatchObject({ message: REEMPLAZO_BLOQUEADO });
      expect(m.tx.documentos_clientes.deleteMany).not.toHaveBeenCalled();
      expect(m.tx.documentos_clientes.create).not.toHaveBeenCalled();
      expect(m.storage.remove).toHaveBeenCalledWith('11111111-aaaa-4aaa-8aaa-111111111111.pdf'); // solo el nuevo
      expect(m.storage.remove).toHaveBeenCalledTimes(1);
    }
  });

  it('si la transacción falla se borra el archivo nuevo y se relanza el error; si no se puede confirmar la limpieza, 503', async () => {
    const falla = montar({ falla: new Error('boom') });
    await expect(falla.service.subir(u, CLIENTE, dto(), archivo())).rejects.toThrow('boom');
    expect(falla.storage.remove).toHaveBeenCalledWith('11111111-aaaa-4aaa-8aaa-111111111111.pdf');
    const sigue = montar({ falla: new Error('boom'), quedaArchivo: true });
    await expect(sigue.service.subir(u, CLIENTE, dto(), archivo())).rejects.toMatchObject({ message: LIMPIEZA_NO_CONFIRMADA });
    await expect(montar({ falla: new Error('boom'), quedaArchivo: true }).service.subir(u, CLIENTE, dto(), archivo())).rejects.toBeInstanceOf(ServiceUnavailableException);
    const ilegible = montar({ falla: new Error('boom'), falloAlLeer: new Error('almacenamiento caído') });
    await expect(ilegible.service.subir(u, CLIENTE, dto(), archivo())).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('un fallo al borrar el archivo reemplazado no tumba una subida ya confirmada', async () => {
    const m = montar({ tipo: { id: 2, nombre: 'CURP actualizada' }, vigentes: [vigente()] });
    m.storage.remove.mockRejectedValueOnce(new Error('sin permiso'));
    await expect(m.service.subir(u, CLIENTE, dto(2), archivo())).resolves.toMatchObject({ estatus: 'por_confirmar' });
  });

  it('si el cliente se pausó mientras esperaba el bloqueo: 409 y se limpia el archivo', async () => {
    const m = montar({ pausadoEnBloqueo: true });
    await expect(m.service.subir(u, CLIENTE, dto(), archivo())).rejects.toBeInstanceOf(ConflictException);
    expect(m.tx.documentos_clientes.create).not.toHaveBeenCalled();
    expect(m.storage.remove).toHaveBeenCalledTimes(1);
  });
});

describe('SubirDocumentoDto', () => {
  const errores = async (valor: object) => (await validate(plainToInstance(SubirDocumentoDto, valor), { whitelist: true, forbidNonWhitelisted: true })).map((e) => e.property);
  it('convierte el tipo del formulario (texto) a número y acepta los opcionales', async () => {
    expect(plainToInstance(SubirDocumentoDto, { tipo_documento_id: '13' }).tipo_documento_id).toBe(13);
    expect(await errores({ tipo_documento_id: '13', numero_referencia: 'R', observaciones: 'o' })).toEqual([]);
    expect(await errores({ tipo_documento_id: '1' })).toEqual([]);
    expect(await errores({ tipo_documento_id: '32767' })).toEqual([]);
  });
  it('rechaza tipo fuera de rango, no numérico o decimal, textos largos o con NUL y campos que decide el servidor', async () => {
    for (const malo of [{}, { tipo_documento_id: '0' }, { tipo_documento_id: '32768' }, { tipo_documento_id: 'abc' }, { tipo_documento_id: '1.5' }, { tipo_documento_id: '' }, { tipo_documento_id: '1', numero_referencia: 'x'.repeat(201) }, { tipo_documento_id: '1', observaciones: 'x'.repeat(2001) }, { tipo_documento_id: '1', observaciones: `a${String.fromCharCode(0)}` }, { tipo_documento_id: '1', estatus: 'si' }, { tipo_documento_id: '1', subido_por: ID }, { tipo_documento_id: '1', fecha_carga: '2020-01-01' }]) {
      expect({ malo, conErrores: (await errores(malo)).length > 0 }).toEqual({ malo, conErrores: true });
    }
  });
});

describe('DocumentosSubirController: roles', () => {
  const guard = new RolesGuard(new Reflector());
  const permite = (nombre: string | null) => {
    const ctx = { getHandler: () => DocumentosSubirController.prototype.subir, getClass: () => DocumentosSubirController, switchToHttp: () => ({ getRequest: () => ({ user: { id: ID, roles: nombre ? { nombre } : null } }) }) } as unknown as ExecutionContext;
    try {
      return guard.canActivate(ctx) === true;
    } catch {
      return false;
    }
  };
  it('suben el asesor y el auxiliar; el administrador, el financiero y quien no tiene rol, no', () => {
    expect(Reflect.getMetadata(ROLES_KEY, DocumentosSubirController)).toEqual(['asesor', 'auxiliar administrativo']);
    expect(permite('asesor')).toBe(true);
    expect(permite('auxiliar administrativo')).toBe(true);
    for (const otro of ['administrador', 'administrador financiero', 'supervisor', null]) expect(permite(otro)).toBe(false);
  });
});
