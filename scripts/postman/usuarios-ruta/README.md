# Sub-colección Newman: usuarios de compatibilidad de Ruta

La colección se deriva de la colección de pruebas integrales del backend de Isaac
(`docs/pruebas-integrales/postman/coleccion.json` en `Isaac-Hernandez-A/h3ga-backend`, 464 peticiones). **No se edita
la colección de Isaac**: `generar-coleccion.mjs` solo la lee y escribe otro archivo. Es independiente de las demás
sub-colecciones.

Cubre `GET/POST /api/ruta/usuarios`, `GET/PATCH /api/ruta/usuarios/:usuarioId`, `PATCH /api/ruta/usuarios/:usuarioId/contrasena`,
`GET /api/ruta/auxiliares`, `GET /api/ruta/catalogos/roles` y `GET /api/ruta/catalogos/tipos-asesor`. Para obtener los tokens
usa `POST /api/auth/login` (el login de Emilio y de Finanzas, que no cambia), así que no depende del PR del login de Ruta.

## Qué contiene

| Carpeta | Origen |
|---|---|
| 00 Tokens | 4 logins con `POST /auth/login`: supervisor (administrador), asesor, auxiliar y administrador financiero |
| 02 Matriz de acceso (Isaac) | 24 peticiones de la matriz de acceso de Isaac (usuarios, auxiliares y los dos catálogos; asesor, auxiliar y supervisor), con sus pruebas y solo la URL cambiada a `/ruta/...` |
| 12 Administrador financiero (nuevas) | 8 peticiones: 403 en toda la superficie nueva |
| 13 Flujo de usuarios (nuevas) | Alta, lectura, edición, 409, 400 por rol de otro esquema, rol y estado sin cambiar, contraseña, y que el administrador financiero no se liste ni se pueda tocar (404). Termina con `GET /usuarios` de Emilio sin cambios |

El supervisor de Isaac es el administrador de este repo. En esta entrega no hay cambio de rol ni activar o desactivar
usuarios (quedan para A4, a la espera del aviso a Gael): la colección comprueba que responden 400.

## Cómo correrla
Requiere una base **de pruebas local** (nombre con `test`) con todas las migraciones aplicadas y Node 24.9 o superior
(el repo usa `@nestjs/common` v12, solo ESM). Los datos y las credenciales los siembra el sembrador compartido
`scripts/postman/avisos/sembrar.mjs`; los archivos que genera se guardan **fuera del repositorio**.

La colección crea usuarios (correos `usrnewman-*@example.test`) que el sembrador no conoce: **bórralos antes de limpiar la
semilla**, o la limpieza de roles fallará por la llave foránea.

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
