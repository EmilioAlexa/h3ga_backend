import { ROLES_KEY } from '../../roles/decorators/roles.decorator';
import { GestionDocumentalController } from './gestion-documental.controller';

// Los roles que declara el guard de cada ruta documental. Editar (PATCH) y eliminar (DELETE) son exclusivas del asesor: el servicio
// ya lo exige con assertAsesor, y el guard debe decir lo mismo para que el 403 salga antes de tocar nada. Leer sigue abierto al auxiliar.
const roles = (metodo: keyof GestionDocumentalController): string[] | undefined =>
  Reflect.getMetadata(ROLES_KEY, GestionDocumentalController.prototype[metodo] as object);

describe('Roles del guard en gestion-documental', () => {
  it.each(['actualizarMetadatos', 'eliminarDocumento', 'cargarDocumento'] as const)('%s es solo del asesor', (metodo) => {
    expect(roles(metodo)).toEqual(['asesor']);
  });

  it('updateEnvio es exclusivo del auxiliar administrativo', () => {
    expect(roles('updateEnvio')).toEqual(['auxiliar administrativo']);
  });

  it.each(['visualizarDocumento', 'descargarDocumento', 'findDocumentos', 'findEnvios'] as const)('%s sigue abierto a asesor y auxiliar administrativo', (metodo) => {
    expect(roles(metodo)).toEqual(['asesor', 'auxiliar administrativo']);
  });
});
