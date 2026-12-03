// Mapa único entre los roles de este repo (roles.nombre) y los de Ruta, el frontend de Isaac: `rol` es el nombre que ese
// frontend espera en la sesión (asesor, auxiliar, supervisor) e `id` el id de rol que expone la capa de compatibilidad
// (los de Isaac: asesor 1, auxiliar 2, supervisor 3; los de aquí son otros). Un rol que no está en el mapa (el administrador
// financiero) no tiene acceso a Ruta.
export type RolRuta = 'asesor' | 'auxiliar' | 'supervisor';

export const ROLES_RUTA: Readonly<Record<string, { rol: RolRuta; id: number }>> = {
  asesor: { rol: 'asesor', id: 1 },
  'auxiliar administrativo': { rol: 'auxiliar', id: 2 },
  administrador: { rol: 'supervisor', id: 3 },
};

export function rolDeRuta(nombreRol: string | null | undefined): { rol: RolRuta; id: number } | null {
  // hasOwn: un nombre como "constructor" no debe resolver a algo del prototipo.
  return nombreRol && Object.hasOwn(ROLES_RUTA, nombreRol) ? ROLES_RUTA[nombreRol] : null;
}
