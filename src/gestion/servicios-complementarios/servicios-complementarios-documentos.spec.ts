import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ServiciosComplementariosService } from './servicios-complementarios.service';

describe('RF-50: documentos de servicios complementarios', () => {
  const user = { id: 'asesor', roles: { nombre: 'asesor' } } as any;
  const dto = { cliente_id: 'cliente', tipo_documento_id: 1 };
  const file = { buffer: Buffer.from('%PDF-1.7\n'), size: 9, mimetype: 'application/pdf', originalname: 'acta.pdf' } as Express.Multer.File;
  let db: any;
  let storage: any;
  let service: ServiciosComplementariosService;
  let documento: any;
  beforeEach(() => {
    documento = { tipo_documento_id: 1, archivo_path: 'viejo.pdf', estatus: 'por_confirmar', etapa_tramite_id: null, eliminado_en: null, eliminado_por: null, _count: { envios_documento: 0, serviciosComplementariosDocumentos: 1 } };
    db = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'cliente' }]),
      $executeRaw: jest.fn(),
      servicios_complementarios_tramite: { findFirst: jest.fn().mockResolvedValue({ id: 'solicitud', cliente_id: 'cliente' }) },
      tipo_documento: { findFirst: jest.fn().mockResolvedValue({ id: 1, nombre: 'Acta de nacimiento certificada' }) },
      documentos_clientes: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn().mockImplementation(() => Promise.resolve(documento)),
        create: jest.fn().mockResolvedValue({ id: 'documento' }), update: jest.fn().mockImplementation(({ data }: any) => { documento = { ...documento, ...data }; return Promise.resolve({ id: 'documento' }); }), delete: jest.fn(),
      },
      servicios_complementarios_documentos: {
        findFirst: jest.fn().mockResolvedValue({ id: 'vinculo' }), create: jest.fn().mockResolvedValue({ id: 'vinculo' }), delete: jest.fn(),
      },
    };
    db.$transaction = jest.fn((fn) => fn(db));
    storage = { save: jest.fn().mockResolvedValue('nuevo.pdf'), remove: jest.fn(), removeStrict: jest.fn(), get: jest.fn().mockRejectedValue(new NotFoundException()) };
    service = new ServiciosComplementariosService(db, {} as any, storage);
  });

  it('rechaza un cliente distinto antes de guardar', async () => {
    await expect(service.subirDocumento('solicitud', { ...dto, cliente_id: 'ajeno' }, file, user)).rejects.toBeInstanceOf(BadRequestException);
    expect(storage.save).not.toHaveBeenCalled();
  });
  it('rechaza un tipo fuera del catálogo y un archivo con firma inválida', async () => {
    db.tipo_documento.findFirst.mockResolvedValue(null);
    await expect(service.subirDocumento('solicitud', dto, file, user)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.subirDocumento('solicitud', dto, { ...file, buffer: Buffer.from('falso') } as any, user)).rejects.toBeInstanceOf(BadRequestException);
    expect(storage.save).not.toHaveBeenCalled();
  });
  it('crea expediente y vínculo en una sola transacción', async () => {
    await service.subirDocumento('solicitud', dto, file, user);
    expect(db.documentos_clientes.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ cliente_id: 'cliente', tipo_documento_id: 1, archivo_path: 'nuevo.pdf', subido_por: 'asesor' }) }));
    expect(db.servicios_complementarios_documentos.create).toHaveBeenCalledWith(expect.objectContaining({ data: { servicio_tramite_id: 'solicitud', documento_id: 'documento' } }));
    expect(db.$transaction).toHaveBeenCalledTimes(1);
  });
  it('compensa el archivo nuevo cuando falla la persistencia del vínculo', async () => {
    db.servicios_complementarios_documentos.create.mockRejectedValue(new Error('falló la base'));
    await expect(service.subirDocumento('solicitud', dto, file, user)).rejects.toThrow('falló la base');
    expect(storage.removeStrict).toHaveBeenCalledWith('nuevo.pdf');
    expect(storage.get).toHaveBeenCalledWith('nuevo.pdf');
  });
  it('edita solo el tipo sin almacenar otro archivo', async () => {
    await service.editarDocumento('solicitud', 'documento', dto, undefined, user);
    expect(storage.save).not.toHaveBeenCalled();
    expect(db.documentos_clientes.update).toHaveBeenCalledWith(expect.objectContaining({ data: { tipo_documento_id: 1 } }));
  });
  it('reemplaza el archivo dentro de la edición', async () => {
    await service.editarDocumento('solicitud', 'documento', dto, file, user);
    expect(db.documentos_clientes.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ archivo_path: 'nuevo.pdf', tipo_documento_id: 1 }) }));
    expect(storage.removeStrict).toHaveBeenCalledWith('viejo.pdf');
  });
  it('informa limpieza pendiente sin eliminar el archivo nuevo confirmado', async () => {
    storage.removeStrict.mockRejectedValueOnce(new Error('proveedor no disponible'));
    await expect(service.editarDocumento('solicitud', 'documento', dto, file, user)).resolves.toMatchObject({ limpieza_archivo_anterior_pendiente: true });
    expect(storage.removeStrict).toHaveBeenCalledWith('viejo.pdf');
    expect(storage.removeStrict).toHaveBeenCalledTimes(1);
  });
  it('bloquea documentos compartidos o confirmados', async () => {
    documento.estatus = 'si';
    await expect(service.editarDocumento('solicitud', 'documento', dto, file, user)).rejects.toBeInstanceOf(ConflictException);
    expect(storage.save).not.toHaveBeenCalled();
  });
  it('requiere confirmación y conserva la desvinculación como operación distinta', async () => {
    await expect(service.eliminarDocumento('solicitud', 'documento', { confirmar: false } as any, user)).rejects.toBeInstanceOf(BadRequestException);
    expect(db.documentos_clientes.delete).not.toHaveBeenCalled();
    await service.eliminarDocumento('solicitud', 'documento', { confirmar: true }, user);
    expect(db.servicios_complementarios_documentos.delete).toHaveBeenCalledWith({ where: { id: 'vinculo' } });
    expect(db.documentos_clientes.delete).toHaveBeenCalledWith({ where: { id: 'documento' } });
    expect(storage.removeStrict).toHaveBeenCalledWith('viejo.pdf');
    expect(db.documentos_clientes.delete).toHaveBeenCalledWith({ where: { id: 'documento' } });
  });
  it('mantiene la marca y no elimina el registro si falla el proveedor; el reintento completa la operación', async () => {
    storage.removeStrict.mockRejectedValueOnce(new Error('falló'));
    await expect(service.eliminarDocumento('solicitud', 'documento', { confirmar: true }, user)).rejects.toMatchObject({ status: 503 });
    expect(documento.eliminado_en).toBeInstanceOf(Date);
    expect(db.documentos_clientes.delete).not.toHaveBeenCalled();
    await service.eliminarDocumento('solicitud', 'documento', { confirmar: true }, user);
    expect(storage.removeStrict).toHaveBeenCalledTimes(2);
    expect(db.documentos_clientes.delete).toHaveBeenCalledTimes(1);
  });
  it('no responde éxito si falla la persistencia final y permite reintentar', async () => {
    db.documentos_clientes.delete.mockRejectedValueOnce(new Error('falló commit'));
    await expect(service.eliminarDocumento('solicitud', 'documento', { confirmar: true }, user)).rejects.toMatchObject({ status: 503 });
    expect(documento.eliminado_en).toBeInstanceOf(Date);
    await expect(service.eliminarDocumento('solicitud', 'documento', { confirmar: true }, user)).resolves.toBeUndefined();
  });
  it('rechaza documentos confirmados, de etapa o compartidos antes de eliminar el archivo', async () => {
    documento.estatus = 'si';
    await expect(service.eliminarDocumento('solicitud', 'documento', { confirmar: true }, user)).rejects.toBeInstanceOf(ConflictException);
    documento.estatus = 'por_confirmar'; documento.etapa_tramite_id = 'etapa';
    await expect(service.eliminarDocumento('solicitud', 'documento', { confirmar: true }, user)).rejects.toBeInstanceOf(ConflictException);
    documento.etapa_tramite_id = null; documento._count.serviciosComplementariosDocumentos = 2;
    await expect(service.eliminarDocumento('solicitud', 'documento', { confirmar: true }, user)).rejects.toBeInstanceOf(ConflictException);
    expect(storage.removeStrict).not.toHaveBeenCalled();
  });

  it('no crea registro ni vínculo si falla el almacenamiento en una subida', async () => {
    storage.save.mockRejectedValueOnce(new Error('almacenamiento caído'));
    await expect(service.subirDocumento('solicitud', dto, file, user)).rejects.toThrow('almacenamiento caído');
    expect(db.documentos_clientes.create).not.toHaveBeenCalled();
    expect(db.servicios_complementarios_documentos.create).not.toHaveBeenCalled();
  });
  it('edita tipo y archivo juntos y limpia el nuevo si falla la actualización', async () => {
    const cambio = { ...dto, tipo_documento_id: 2 };
    db.tipo_documento.findFirst.mockResolvedValue({ id: 2, nombre: 'Otro documento' });
    await service.editarDocumento('solicitud', 'documento', cambio, file, user);
    expect(db.documentos_clientes.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ tipo_documento_id: 2, archivo_path: 'nuevo.pdf' }) }));
    db.documentos_clientes.update.mockRejectedValueOnce(new Error('actualización fallida'));
    await expect(service.editarDocumento('solicitud', 'documento', cambio, file, user)).rejects.toThrow('actualización fallida');
    expect(storage.removeStrict).toHaveBeenCalledWith('nuevo.pdf');
  });
  it('rechaza documentos ajenos y archivos físicos que permanecen tras borrar', async () => {
    db.servicios_complementarios_documentos.findFirst.mockResolvedValueOnce(null);
    await expect(service.eliminarDocumento('solicitud', 'documento', { confirmar: true }, user)).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.removeStrict).not.toHaveBeenCalled();
    storage.get.mockResolvedValueOnce({ stream: { destroy: jest.fn() } });
    await expect(service.eliminarDocumento('solicitud', 'documento', { confirmar: true }, user)).rejects.toMatchObject({ status: 503 });
    expect(db.documentos_clientes.delete).not.toHaveBeenCalled();
  });

});
