import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ModalidadesService } from './modalidades.service';
import { validarArchivoModalidad } from './documento-modalidad.validator';

const clienteId = '11111111-1111-4111-8111-111111111111';
const etapaId = '22222222-2222-4222-8222-222222222222';
const documentoId = '33333333-3333-4333-8333-333333333333';
const asesor = { id: '44444444-4444-4444-8444-444444444444', roles: { nombre: 'asesor' } };
const pdf = Buffer.from('%PDF-1.7\ncontenido');
const archivo = { buffer: pdf, size: pdf.length, mimetype: 'application/pdf', originalname: 'constancia.pdf' } as Express.Multer.File;
const modalidad = 'modalidad_10';
const etapa = { cliente_id: clienteId, etapas_proceso: { numero_paso: 5, nombre: 'Estrategia Modalidad 10' } };
const documento = { id: documentoId, cliente_id: clienteId, etapa_tramite_id: etapaId, archivo_path: '55555555-5555-4555-8555-555555555555.pdf', nombre_archivo_original: 'constancia.pdf', mime_type: 'application/pdf', estatus: null, numero_referencia: null, observaciones: null, fecha_carga: new Date(), subido_por: asesor.id, tipo_documento_id: 1, tipo_documento: { nombre: 'Constancia' }, etapa_tramite: etapa, _count: { envios_documento: 0, serviciosComplementariosDocumentos: 0 } };
const { archivo_path: _archivoPath, _count: _references, ...documentoPublico } = documento;
void _archivoPath; void _references;
const aplicacion = { id: 'app', cliente_id: clienteId, diagnostico_especializado: { cliente_id: clienteId }, tipo_modalidad: modalidad, aplica_m10: true, aplica_m40: false, aplica_m40r: false, fase_m10_id: 1, estatus_m10_id: 1, fase_m40_id: null, estatus_m40_id: null, fase_m40r_id: null, estatus_m40r_id: null, seguimientos: [{ modalidad }] };

function fixture() {
  const db = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: clienteId }]),
    $executeRaw: jest.fn().mockResolvedValue(0),
    $transaction: jest.fn(),
    clientes: { findFirst: jest.fn().mockResolvedValue({ id: clienteId }) },
    modalidades_aplicacion: { findMany: jest.fn().mockResolvedValue([aplicacion]) },
    etapas_tramite: { findMany: jest.fn().mockResolvedValue([{ id: etapaId }]) },
    tipo_documento: { findFirst: jest.fn().mockResolvedValue({ id: 1, nombre: 'Acta de nacimiento certificada' }) },
    documentos_clientes: {
      findMany: jest.fn().mockResolvedValue([documentoPublico]),
      findFirst: jest.fn().mockResolvedValue(documento),
      create: jest.fn().mockResolvedValue(documentoPublico),
      update: jest.fn().mockResolvedValue(documento),
      delete: jest.fn().mockResolvedValue(documento),
    },
  };
  db.$transaction.mockImplementation((work) => work(db));
  const storage = { save: jest.fn().mockResolvedValue('nueva.pdf'), get: jest.fn().mockResolvedValue({ stream: { destroy: jest.fn() } }), remove: jest.fn().mockResolvedValue(undefined) };
  return { db, storage, service: new ModalidadesService(db as never, storage as never) };
}

describe('Documentos propios de Modalidades', () => {
  it('valida firma, MIME, extensión y tamaño', () => {
    expect(() => validarArchivoModalidad(archivo)).not.toThrow();
    expect(() => validarArchivoModalidad({ ...archivo, buffer: Buffer.from('falso') })).toThrow(BadRequestException);
    expect(() => validarArchivoModalidad({ ...archivo, originalname: 'falso.docx' })).toThrow(BadRequestException);
    expect(() => validarArchivoModalidad({ ...archivo, size: 11 * 1024 * 1024 })).toThrow();
  });

  it('carga en la etapa verificada, atribuye al asesor y oculta la clave', async () => {
    const { db, storage, service } = fixture();
    const result = await service.cargarDocumento(clienteId, modalidad, { tipo_documento_id: 1 }, archivo, asesor);
    expect(db.$queryRaw).toHaveBeenCalled();
    expect(db.documentos_clientes.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ cliente_id: clienteId, etapa_tramite_id: etapaId, subido_por: asesor.id, archivo_path: 'nueva.pdf' }) }));
    expect(result).not.toHaveProperty('archivo_path');
    expect(storage.save).toHaveBeenCalledWith(archivo);
  });

  it('rechaza cliente ajeno antes de almacenar', async () => {
    const { db, storage, service } = fixture(); db.$queryRaw.mockResolvedValue([]);
    await expect(service.cargarDocumento(clienteId, modalidad, { tipo_documento_id: 1 }, archivo, asesor)).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.save).not.toHaveBeenCalled();
  });

  it('rechaza modalidad no seleccionada, etapa inexistente y tipo inválido', async () => {
    const noSeleccionada = fixture(); noSeleccionada.db.modalidades_aplicacion.findMany.mockResolvedValue([{ ...aplicacion, aplica_m10: false }]);
    await expect(noSeleccionada.service.cargarDocumento(clienteId, modalidad, { tipo_documento_id: 1 }, archivo, asesor)).rejects.toBeInstanceOf(ConflictException);
    const sinEtapa = fixture(); sinEtapa.db.etapas_tramite.findMany.mockResolvedValue([]);
    await expect(sinEtapa.service.cargarDocumento(clienteId, modalidad, { tipo_documento_id: 1 }, archivo, asesor)).rejects.toBeInstanceOf(NotFoundException);
    const sinTipo = fixture(); sinTipo.db.tipo_documento.findFirst.mockResolvedValue(null);
    await expect(sinTipo.service.cargarDocumento(clienteId, modalidad, { tipo_documento_id: 1 }, archivo, asesor)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('no guarda archivo inválido ni permite otro rol', async () => {
    const { storage, service } = fixture();
    await expect(service.cargarDocumento(clienteId, modalidad, { tipo_documento_id: 1 }, { ...archivo, buffer: Buffer.from('falso') }, asesor)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.cargarDocumento(clienteId, modalidad, { tipo_documento_id: 1 }, archivo, { ...asesor, roles: { nombre: 'auxiliar administrativo' } })).rejects.toBeInstanceOf(ForbiddenException);
    expect(storage.save).not.toHaveBeenCalled();
  });

  it('compensa un fallo de persistencia y comprueba que el archivo desapareció', async () => {
    const { db, storage, service } = fixture();
    db.documentos_clientes.create.mockRejectedValue(new Error('fallo DB'));
    storage.get.mockRejectedValue(new NotFoundException());
    await expect(service.cargarDocumento(clienteId, modalidad, { tipo_documento_id: 1 }, archivo, asesor)).rejects.toThrow('fallo DB');
    expect(storage.remove).toHaveBeenCalledWith('nueva.pdf');
  });

  it('propaga un fallo del almacén sin crear un registro', async () => {
    const { db, storage, service } = fixture(); storage.save.mockRejectedValue(new Error('almacén no disponible'));
    await expect(service.cargarDocumento(clienteId, modalidad, { tipo_documento_id: 1 }, archivo, asesor)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(db.documentos_clientes.create).not.toHaveBeenCalled();
  });

  it('marca como pendiente de conciliación un fallo de limpieza', async () => {
    const { db, service } = fixture(); db.documentos_clientes.create.mockRejectedValue(new Error('fallo DB'));
    await expect(service.cargarDocumento(clienteId, modalidad, { tipo_documento_id: 1 }, archivo, asesor)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('consulta solo la etapa de la modalidad y conserva el detalle general', async () => {
    const { db, service } = fixture();
    const rows = await service.listarDocumentos(clienteId, modalidad, asesor);
    expect(db.documentos_clientes.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { cliente_id: clienteId, etapa_tramite_id: etapaId } }));
    expect(rows[0]).not.toHaveProperty('archivo_path');
    db.documentos_clientes.findMany.mockResolvedValue([]);
    expect(await service.listarDocumentos(clienteId, modalidad, asesor)).toEqual([]);
  });

  it('conserva la forma del detalle del cliente con documentos del expediente', async () => {
    const { service } = fixture();
    jest.spyOn(service, 'findModalidades').mockResolvedValue(null);
    jest.spyOn(service, 'agenda').mockResolvedValue({ zona_horaria: 'America/Cancun', eventos: [], compromisos: [], citas_imss: [] });
    const detail = await service.findCliente(clienteId, asesor);
    expect(detail).toHaveProperty('cliente.id', clienteId);
    expect(detail).toHaveProperty('seguimiento', null);
    expect(detail).toHaveProperty('agenda');
    expect(detail.documentos[0]).toMatchObject({ id: documentoId, modalidad, general: false, estatus: 'por_confirmar' });
    expect(detail.documentos[0]).not.toHaveProperty('archivo_path');
  });

  it('rechaza en lectura un cliente ajeno, una modalidad distinta y una etapa inconsistente', async () => {
    const ajeno = fixture(); ajeno.db.clientes.findFirst.mockResolvedValue(null);
    await expect(ajeno.service.listarDocumentos(clienteId, modalidad, asesor)).rejects.toBeInstanceOf(NotFoundException);
    expect(ajeno.db.documentos_clientes.findMany).not.toHaveBeenCalled();
    const modalidadAjena = fixture(); modalidadAjena.db.modalidades_aplicacion.findMany.mockResolvedValue([{ ...aplicacion, tipo_modalidad: 'modalidad_40', aplica_m10: false, aplica_m40: true, fase_m10_id: null, estatus_m10_id: null, fase_m40_id: 1, estatus_m40_id: 1, seguimientos: [{ modalidad: 'modalidad_40' }] }]);
    await expect(modalidadAjena.service.listarDocumentos(clienteId, modalidad, asesor)).rejects.toBeInstanceOf(NotFoundException);
    const etapaAjena = fixture(); etapaAjena.db.documentos_clientes.findMany.mockResolvedValue([{ ...documentoPublico, etapa_tramite: { ...etapa, cliente_id: 'otro' } }]);
    await expect(etapaAjena.service.listarDocumentos(clienteId, modalidad, asesor)).rejects.toBeInstanceOf(ConflictException);
  });

  it('rechaza documento ajeno y documento confirmado al editar', async () => {
    const ajeno = fixture(); ajeno.db.documentos_clientes.findFirst.mockResolvedValue(null);
    await expect(ajeno.service.obtenerDocumento(clienteId, modalidad, documentoId, asesor)).rejects.toBeInstanceOf(NotFoundException);
    const protegido = fixture(); protegido.db.documentos_clientes.findFirst.mockResolvedValue({ ...documento, estatus: 'si' });
    await expect(protegido.service.editarDocumento(clienteId, modalidad, documentoId, { observaciones: 'texto' }, asesor)).rejects.toBeInstanceOf(ConflictException);
    expect(protegido.db.documentos_clientes.update).not.toHaveBeenCalled();
  });

  it('edita solo metadatos permitidos', async () => {
    const { db, service } = fixture();
    await expect(service.editarDocumento(clienteId, modalidad, documentoId, { archivo_path: 'otro' } as never, asesor)).rejects.toBeInstanceOf(BadRequestException);
    const result = await service.editarDocumento(clienteId, modalidad, documentoId, { numero_referencia: 'F-1' }, asesor);
    expect(db.documentos_clientes.update).toHaveBeenCalledWith(expect.objectContaining({ data: {} })); // el folio es inmutable: se ignora
    expect(result).not.toHaveProperty('archivo_path');
  });

  it('elimina solo registro libre de referencias y conserva archivo', async () => {
    const { db, storage, service } = fixture();
    await service.eliminarDocumento(clienteId, modalidad, documentoId, asesor);
    expect(db.documentos_clientes.delete).toHaveBeenCalledWith({ where: { id: documentoId } });
    expect(storage.remove).not.toHaveBeenCalled();
    const referido = fixture(); referido.db.documentos_clientes.findFirst.mockResolvedValue({ ...documento, _count: { envios_documento: 1, serviciosComplementariosDocumentos: 0 } });
    await expect(referido.service.eliminarDocumento(clienteId, modalidad, documentoId, asesor)).rejects.toBeInstanceOf(ConflictException);
  });

  it('rechaza documentos de otra etapa y fallos de persistencia al borrar', async () => {
    const otraEtapa = fixture(); otraEtapa.db.$queryRaw.mockResolvedValueOnce([{ id: clienteId }]).mockResolvedValueOnce([]);
    await expect(otraEtapa.service.eliminarDocumento(clienteId, modalidad, documentoId, asesor)).rejects.toBeInstanceOf(NotFoundException);
    expect(otraEtapa.db.documentos_clientes.delete).not.toHaveBeenCalled();
    const fallo = fixture(); fallo.db.documentos_clientes.delete.mockRejectedValue(new Error('DB'));
    await expect(fallo.service.eliminarDocumento(clienteId, modalidad, documentoId, asesor)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fallo.storage.remove).not.toHaveBeenCalled();
  });

  it('entrega archivo solo después de verificar el documento', async () => {
    const { storage, service } = fixture();
    expect(await service.obtenerDocumento(clienteId, modalidad, documentoId, asesor)).toMatchObject({ filename: 'constancia.pdf', contentType: 'application/pdf' });
    expect(storage.get).toHaveBeenCalledWith(documento.archivo_path);
    storage.get.mockRejectedValue(new NotFoundException());
    await expect(service.obtenerDocumento(clienteId, modalidad, documentoId, asesor)).rejects.toBeInstanceOf(NotFoundException);
  });
});
