import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateEnvioDto } from './update-envio.dto';

describe('UpdateEnvioDto', () => {
  const errors = (body: object) => validate(plainToInstance(UpdateEnvioDto, body), { whitelist: true, forbidNonWhitelisted: true });

  it.each([
    [{ titulo: 'Título actualizado' }, true],
    [{ tipo_documento_id: 5 }, true],
    [{ tipo_documento_id: '5' }, false],
    [{ tarea_id: null }, true],
    [{ tarea_id: 'no-es-uuid' }, false],
    [{ titulo: null }, false],
    [{ tipo_documento_id: null }, false],
    [{ tipo_documento_id: true }, false],
    [{ tipo_documento_id: '' }, false],
    [{ tipo_documento_id: 0 }, false],
    [{ tipo_documento_id: 32768 }, false],
    [{ cliente_id: 'no-permitido' }, false],
    [{ creado_por: 'no-permitido' }, false],
    [{ estatus_id: 1 }, false],
    [{ documento_cliente_id: 'no-permitido' }, false],
    [{ observaciones: 'no-permitido' }, false],
    [{ versiones_documento: [] }, false],
  ])('valida %j', async (body, valido) => {
    expect((await errors(body)).length === 0).toBe(valido);
  });
});
