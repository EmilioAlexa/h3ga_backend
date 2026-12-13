# Sub-colección Newman: usuarios de compatibilidad de Ruta

La colección se deriva de la colección de pruebas integrales del backend de Isaac
(`docs/pruebas-integrales/postman/coleccion.json` en `Isaac-Hernandez-A/h3ga-backend`, 464 peticiones). **No se edita
la colección de Isaac**: `generar-coleccion.mjs` solo la lee y escribe otro archivo. Es independiente de las demás
sub-colecciones.

Cubre `GET/POST /api/ruta/usuarios`, `GET/PATCH /api/ruta/usuarios/:usuarioId`, `PATCH /api/ruta/usuarios/:usuarioId/contrasena`,
`GET /api/ruta/auxiliares`, `GET /api/ruta/catalogos/roles` y `GET /api/ruta/catalogos/tipos-asesor`. Para obtener los tokens
usa `POST /api/auth/login` (el login de Emilio y de Finanzas, que no cambia). `POST /api/ruta/auth/login` solo se usa para comprobar
que un usuario desactivado no entra y que el reactivado sí.

## Qué contiene

| Carpeta | Origen |
|---|---|
| 00 Tokens | 4 logins con `POST /auth/login`: supervisor (administrador), asesor, auxiliar y administrador financiero |
| 02 Matriz de acceso (Isaac) | 24 peticiones de la matriz de acceso de Isaac (usuarios, auxiliares y los dos catálogos; asesor, auxiliar y supervisor), con sus pruebas y solo la URL cambiada a `/ruta/...` |
| 12 Administrador financiero (nuevas) | 8 peticiones: 403 en toda la superficie nueva |
| 13 Flujo de usuarios (nuevas) | Alta, lectura, edición, 409, 400 por `rol_id` de otro esquema, contraseña, el flujo A4 (abajo) y que el administrador financiero no se liste ni se pueda tocar (404). Termina con `GET /usuarios` de Emilio sin cambios |

El supervisor de Isaac es el administrador de este repo.

### Flujo A4 (peticiones con prefijo `[A4]`): cambio de rol y activar o desactivar

`PATCH /api/ruta/usuarios/:id` ya acepta `rol_id` y `activo` (antes respondía 400). La colección recorre el flujo real con el usuario
que ella misma crea (un asesor sin clientes):

1. Con el token del usuario nuevo, `GET /api/clientes` y `GET /api/ruta/catalogos/roles` dan 200.
2. El supervisor lo desactiva (`activo: false`, 200). El **mismo token**, aún vigente, da **401 al instante** en `/api/clientes`,
   `/api/ruta/catalogos/roles` y `/api/ruta/usuarios`; el login (`/api/auth/login` y `/api/ruta/auth/login`) también da 401, y el usuario
   aparece en `?activo=false`.
3. Lo reactiva (`activo: true`, 200): el mismo token vuelve a dar 200 en las dos rutas y el login funciona.
4. Cambio de rol sin datos asociados: asesor a auxiliar (200, `tipo_asesor_id` en `null`, y su token ya recibe 403 en
   `/api/ruta/auxiliares`) y de vuelta a asesor.
5. Rol bloqueado: el asesor sembrado, que tiene clientes, no pasa a auxiliar (409) y el auxiliar sembrado, con una autorización activa,
   no pasa a asesor (409); los dos siguen con su rol. El 409 por contratos o tareas abiertas lo cubre la e2e
   `test/sesion-usuarios-ruta.e2e-spec.ts` (aquí no se siembran contratos).
6. Nadie se cambia el rol ni se desactiva a sí mismo: el supervisor recibe 400 con `activo: false` y con `rol_id: 1`, y 200 si manda sus
   mismos valores; sigue con acceso.
7. El administrador financiero sigue intocable: 404 con `activo: false` y con `rol_id: 1`.

El 409 de "último administrador activo" y la carrera de dos desactivaciones simultáneas no se pueden provocar de forma determinista desde
Newman (el actor siempre cuenta como otro administrador activo); los cubre la e2e.

## Cómo correrla
Requiere una base **de pruebas local** (nombre con `test`) con todas las migraciones aplicadas y Node 24.9 o superior
(el repo usa `@nestjs/common` v12, solo ESM). Los datos y las credenciales los siembra el sembrador compartido
`scripts/postman/avisos/sembrar.mjs`; los archivos que genera se guardan **fuera del repositorio**.

La colección crea usuarios (correos `usrnewman-*@example.test`) que el sembrador no conoce: **bórralos antes de limpiar la
semilla**, o la limpieza de roles fallará por la llave foránea. No modifica a los usuarios sembrados (solo prueba que no cambian).
Son unas 78 peticiones y el login limita a 5 por minuto: la corrida tarda unos 16 minutos.

```powershell
$env:DATABASE_URL = "postgresql://USUARIO:CLAVE@localhost:PUERTO/BASE_test?schema=public"
# 1. API contra esa base, por ejemplo con PORT=3099 (el prefijo global es /api)
# 2. sembrar
node scripts/postman/avisos/sembrar.mjs --semilla $env:TEMP\semilla.json --entorno $env:TEMP\entorno.json --base-url http://localhost:3099/api
# 3. generar y correr (el login tiene un límite de 5 por minuto por IP: de ahí el retardo)
node scripts/postman/usuarios-ruta/generar-coleccion.mjs RUTA\coleccion-de-isaac.json $env:TEMP\coleccion.json
npx newman run $env:TEMP\coleccion.json -e $env:TEMP\entorno.json --delay-request 12500
# 4. borrar los usuarios que creó la colección (psql contra la misma base de pruebas)
#    DELETE FROM usuarios WHERE correo_electronico LIKE 'usrnewman-%@example.test';
# 5. limpiar lo sembrado
node scripts/postman/avisos/sembrar.mjs --limpiar $env:TEMP\semilla.json
```
