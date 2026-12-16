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
const aplicacion = { id: 'app', cliente_id: clienteId, diagnostico_especializado: { cliente_id: clienteId }, tipo_modalidad: 'modalidad_10', aplica_m10: true, aplica_m40: false, aplica_m40r: false, fase_m10_id: null, estatus_m10_id: null, fase_m40_id: null, estatus_m40_id: null, fase_m40r_id: null, estatus_m40r_id: null, seguimientos: [{ modalidad, fecha_cita_imss:null, ultimo_salario_diario_registrado:null, motivo_cierre:null, creado_el:new Date(), actualizado_el:new Date(), creado_por:null, actualizado_por:null }] };

function fixture() {
  const db = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: clienteId, eliminado_en: null }]),
    $executeRaw: jest.fn().mockResolvedValue(0),
    $transaction: jest.fn(),
    clientes: { findFirst: jest.fn().mockResolvedValue({ id: clienteId }) },
    modalidades_aplicacion: { findMany: jest.fn().mockResolvedValue([aplicacion]) },
    estatus_tramite: { findMany: jest.fn().mockResolvedValue([{id:2,nombre:'Por iniciar',categoria:'pendiente',avance_min:null},{id:3,nombre:'En proceso cliente',categoria:'en_proceso',avance_min:20},{id:4,nombre:'En proceso asesor',categoria:'en_proceso',avance_min:20},{id:5,nombre:'En proceso Instituto',categoria:'en_proceso',avance_min:20},{id:6,nombre:'Finalizado',categoria:'finalizado',avance_min:null},{id:7,nombre:'Bloqueado',categoria:'bloqueado',avance_min:null},{id:8,nombre:'Cancelado',categoria:'cancelado',avance_min:null},{id:9,nombre:'Detenido',categoria:'detenido',avance_min:null}]), findFirst: jest.fn().mockResolvedValue({id:2,nombre:'Por iniciar',categoria:'pendiente',avance_porcentaje_fijo:10}) },
    etapas_proceso: { findFirst: jest.fn().mockResolvedValue({ id: 50, numero_paso: 5, nombre: 'Estrategia Modalidad 10' }) },
    etapas_tramite_historial: { create: jest.fn() },
    avisos: { updateMany: jest.fn() },
    etapas_tramite: { findMany: jest.fn().mockResolvedValue([{ id: etapaId, cliente_id: clienteId, estatus_id: 2, avance_porcentaje: 10, accion_a_realizar: null, fecha_compromiso: null, fecha_completada: null, estatus_tramite: { id:2, nombre:'Por iniciar', categoria:'pendiente' } }]), findUnique: jest.fn().mockResolvedValue({ id: etapaId, cliente_id: clienteId, estatus_id: 2, avance_porcentaje: 10, accion_a_realizar: null, fecha_compromiso: null, fecha_completada: null, estatus_tramite: { id:2, nombre:'Por iniciar', categoria:'pendiente' } }), createMany: jest.fn().mockResolvedValue({count:1}), update: jest.fn() },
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
  const reloj = { ahora: () => new Date('2026-05-15T12:00:00Z') };
  return { db, storage, service: new ModalidadesService(db as never, storage as never, reloj as any) };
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
    expect(db.documentos_clientes.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { cliente_id: clienteId, etapa_tramite_id: etapaId, eliminado_en: null } }));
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
    const modalidadAjena = fixture(); modalidadAjena.db.modalidades_aplicacion.findMany.mockResolvedValue([{ ...aplicacion, tipo_modalidad: 'modalidad_40', aplica_m10: false, aplica_m40: true, fase_m10_id: null, estatus_m10_id: null, fase_m40_id: 1, estatus_m40_id: 1, seguimientos: [{ modalidad: 'modalidad_40', fecha_cita_imss:null, ultimo_salario_diario_registrado:null, motivo_cierre:null, creado_el:new Date(), actualizado_el:new Date(), creado_por:null, actualizado_por:null }] }]);
    await expect(modalidadAjena.service.listarDocumentos(clienteId, modalidad, asesor)).rejects.toBeInstanceOf(NotFoundException);
    const etapaAjena = fixture(); etapaAjena.db.documentos_clientes.findMany.mockResolvedValue([{ ...documentoPublico, etapa_tramite: { ...etapa, cliente_id: 'otro' } }]);
    await expect(etapaAjena.service.listarDocumentos(clienteId, modalidad, asesor)).rejects.toBeInstanceOf(ConflictException);
  });

  it('rechaza documento ajeno y documento confirmado al editar', async () => {
    const ajeno = fixture(); ajeno.db.documentos_clientes.findFirst.mockResolvedValue(null);
    await expect(ajeno.service.obtenerDocumento(clienteId, modalidad, documentoId, asesor)).rejects.toBeInstanceOf(NotFoundException);
    const protegido = fixture(); protegido.db.documentos_clientes.findFirst.mockResolvedValue({ ...documento, estatus: 'si' });
    await expect(protegido.service.editarDocumento(clienteId, modalidad, documentoId, { nombre_archivo_original: 'nuevo.pdf' }, undefined, asesor)).rejects.toBeInstanceOf(ConflictException);
    expect(protegido.db.documentos_clientes.update).not.toHaveBeenCalled();
  });

  it('edita tipo y nombre sin duplicar el archivo ni cambiar el identificador', async () => {
    const { db, service } = fixture();
    await expect(service.editarDocumento(clienteId, modalidad, documentoId, { archivo_path: 'otro' } as never, undefined, asesor)).rejects.toBeInstanceOf(BadRequestException);
    const result = await service.editarDocumento(clienteId, modalidad, documentoId, { tipo_documento_id: 1, nombre_archivo_original: 'nuevo.pdf' }, undefined, asesor);
    expect(db.documentos_clientes.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ tipo_documento_id: 1, nombre_archivo_original: 'nuevo.pdf' }) }));
    expect(result).not.toHaveProperty('archivo_path');
  });

  it('rechaza nombres peligrosos y extensiones incompatibles', async () => {
    const { service } = fixture();
    await expect(service.editarDocumento(clienteId, modalidad, documentoId, { nombre_archivo_original: '../otro.pdf' }, undefined, asesor)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.editarDocumento(clienteId, modalidad, documentoId, { nombre_archivo_original: 'otro.docx' }, undefined, asesor)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.editarDocumento(clienteId, modalidad, documentoId, { nombre_archivo_original: null } as never, undefined, asesor)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('traslada solo a una modalidad asignada y conserva el identificador', async () => {
    const { db, service } = fixture();
    db.modalidades_aplicacion.findMany.mockResolvedValue([{ ...aplicacion, aplica_m40r: true, tipo_modalidad: 'mixto', fase_m40r_id: 1, estatus_m40r_id: 1, seguimientos: [{ modalidad }, { modalidad: 'modalidad_40_retroactiva' }] }]);
    db.etapas_tramite.findMany.mockResolvedValueOnce([{ id: etapaId }]).mockResolvedValueOnce([{ id: '66666666-6666-4666-8666-666666666666' }]);
    const result = await service.editarDocumento(clienteId, modalidad, documentoId, { modalidad_destino: 'modalidad_40_retroactiva' }, undefined, asesor);
    expect(db.documentos_clientes.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: documentoId }, data: { etapa_tramite_id: '66666666-6666-4666-8666-666666666666' } }));
    expect(result.modalidad).toBe('modalidad_40_retroactiva');
  });

  it('rechaza destino no asignado antes de modificar el documento', async () => {
    const { db, service } = fixture();
    await expect(service.editarDocumento(clienteId, modalidad, documentoId, { modalidad_destino: 'modalidad_40_retroactiva' }, undefined, asesor)).rejects.toBeInstanceOf(NotFoundException);
    expect(db.documentos_clientes.update).not.toHaveBeenCalled();
  });

  it('conserva el archivo original si falla el reemplazo', async () => {
    const { db, storage, service } = fixture();
    storage.save.mockRejectedValue(new Error('almacén'));
    await expect(service.editarDocumento(clienteId, modalidad, documentoId, {}, archivo, asesor)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(db.documentos_clientes.update).not.toHaveBeenCalled();
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('reemplaza el archivo conservando el identificador y el anterior para conciliación', async () => {
    const { db, storage, service } = fixture();
    const result = await service.editarDocumento(clienteId, modalidad, documentoId, {}, archivo, asesor);
    expect(db.documentos_clientes.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: documentoId }, data: expect.objectContaining({ archivo_path: 'nueva.pdf', mime_type: 'application/pdf' }) }));
    expect(result.id).toBe(documentoId);
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('no borra el reemplazo si falla la confirmación de la base de datos', async () => {
    const { db, storage, service } = fixture();
    db.documentos_clientes.update.mockRejectedValue(new Error('DB'));
    await expect(service.editarDocumento(clienteId, modalidad, documentoId, {}, archivo, asesor)).rejects.toThrow('DB');
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('elimina lógicamente sin borrar registro ni archivo', async () => {
    const { db, storage, service } = fixture();
    await service.eliminarDocumento(clienteId, modalidad, documentoId, asesor);
    expect(db.documentos_clientes.update).toHaveBeenCalledWith({ where: { id: documentoId }, data: { eliminado_en: expect.any(Date), eliminado_por: asesor.id } });
    expect(db.documentos_clientes.delete).not.toHaveBeenCalled();
    expect(storage.remove).not.toHaveBeenCalled();
  });
  it('permite eliminar documentos confirmados o referenciados', async () => {
    const { db, service } = fixture();
    db.documentos_clientes.findFirst.mockResolvedValue({ ...documento, estatus: 'si', _count: { envios_documento: 1, serviciosComplementariosDocumentos: 1 } });
    await service.eliminarDocumento(clienteId, modalidad, documentoId, asesor);
    expect(db.documentos_clientes.update).toHaveBeenCalledTimes(1);
    expect(db.documentos_clientes.delete).not.toHaveBeenCalled();
  });
  it('repite DELETE sin cambiar fecha ni responsable originales', async () => {
    const { db, service } = fixture();
    db.$queryRaw.mockResolvedValueOnce([{ id: clienteId }]).mockResolvedValueOnce([{ id: documentoId, eliminado_en: new Date('2020-01-01') }]);
    await service.eliminarDocumento(clienteId, modalidad, documentoId, asesor);
    expect(db.documentos_clientes.update).not.toHaveBeenCalled();
  });
  it('permite DELETE en modalidad concluida y rechaza otro asesor', async () => {
    const concluida = fixture();
    concluida.db.modalidades_aplicacion.findMany.mockResolvedValue([{ ...aplicacion, fase_m10_id: 106, estatus_m10_id: 206 }]);
    await concluida.service.eliminarDocumento(clienteId, modalidad, documentoId, asesor);
    expect(concluida.db.documentos_clientes.update).toHaveBeenCalledTimes(1);
    const ajeno = fixture(); ajeno.db.$queryRaw.mockResolvedValue([]);
    await expect(ajeno.service.eliminarDocumento(clienteId, modalidad, documentoId, asesor)).rejects.toBeInstanceOf(NotFoundException);
    expect(ajeno.db.documentos_clientes.update).not.toHaveBeenCalled();
  });

  it('rechaza documentos de otra etapa al solicitar el borrado', async () => {
    const otraEtapa = fixture(); otraEtapa.db.$queryRaw.mockResolvedValueOnce([{ id: clienteId }]).mockResolvedValueOnce([]);
    await expect(otraEtapa.service.eliminarDocumento(clienteId, modalidad, documentoId, asesor)).rejects.toBeInstanceOf(NotFoundException);
    expect(otraEtapa.db.documentos_clientes.delete).not.toHaveBeenCalled();
  });

  it('entrega archivo solo después de verificar el documento', async () => {
    const { storage, service } = fixture();
    expect(await service.obtenerDocumento(clienteId, modalidad, documentoId, asesor)).toMatchObject({ filename: 'constancia.pdf', contentType: 'application/pdf' });
    expect(storage.get).toHaveBeenCalledWith(documento.archivo_path);
    storage.get.mockRejectedValue(new NotFoundException());
    await expect(service.obtenerDocumento(clienteId, modalidad, documentoId, asesor)).rejects.toBeInstanceOf(NotFoundException);
  });
});
