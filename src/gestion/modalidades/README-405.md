# Modalidades 4.0.5 — Contrato definitivo (estatus_tramite / etapas_tramite)

## Fuente de verdad
- El seguimiento individual de cada modalidad usa **`etapas_tramite`** como única fuente de verdad.
- Correspondencia fija:
  - F5 / paso 5: `Estrategia Modalidad 10` (`modalidad_10`)
  - F6 / paso 6: `Estrategia Modalidad 40` (`modalidad_40`)
  - F7 / paso 7: `Modalidad 40 retroactiva` (`modalidad_40_retroactiva`)
- El catálogo de estados es el compartido **`estatus_tramite`** (IDs reales de BD).
- Las estructuras físicas anteriores (`modalidades_aplicacion.fase_*_id` / `estatus_*_id`, tablas `fase_modalidad` / `estatus_modalidad`) se conservan en BD pero **no se usan** funcionalmente por Modalidades, no se consultan, no se actualizan y no se exponen.

## Catálogo
`GET /api/gestion/modalidades/catalogos` (rol: asesor)

Respuesta:
```json
{
  "estatus": [
    { "id": <int>, "nombre": "Por iniciar", "categoria": "...", "terminal": false, "alternativo": false },
    { "id": <int>, "nombre": "En proceso cliente", "categoria": "...", "terminal": false, "alternativo": false },
    { "id": <int>, "nombre": "En proceso asesor", "categoria": "...", "terminal": false, "alternativo": false },
    { "id": <int>, "nombre": "En proceso Instituto", "categoria": "...", "terminal": false, "alternativo": false },
    { "id": <int>, "nombre": "Finalizado", "categoria": "...", "terminal": true, "alternativo": false },
    { "id": <int>, "nombre": "Bloqueado", "categoria": "...", "terminal": false, "alternativo": true },
    { "id": <int>, "nombre": "Cancelado", "categoria": "...", "terminal": false, "alternativo": true },
    { "id": <int>, "nombre": "Detenido", "categoria": "...", "terminal": false, "alternativo": true }
  ]
}
```
- Devuelve solo los 8 estados seleccionables, en ese orden, con IDs reales de `estatus_tramite`.
- **No** expone `fases`.
- **No** incluye `No aplica` (se conserva en catálogo compartido para reglas de asignación/aplicabilidad, pero no es seleccionable en seguimiento individual).

## PATCH seguimiento individual
`PATCH /api/gestion/modalidades/clientes/:clienteId/modalidades/:modalidad` (rol: asesor)

Body (campos admitidos; al menos uno):
```json
{
  "estatus_id": 4,
  "motivo_rechazo": "texto",
  "fecha_cita_imss": "2026-05-20",
  "ultimo_salario_diario_registrado": "350.25"
}
```
- `estatus_id` (opcional, int): ID real de `estatus_tramite`. Debe pertenecer a los 8 estados permitidos. `No aplica` se rechaza.
- `motivo_rechazo` (opcional, string): **obligatorio cuando el estatus nuevo es `Bloqueado`** (regla compartida de etapas). No se exige para Cancelado/Detenido.
- `fecha_cita_imss` (opcional, date|null): se conserva en `modalidades_seguimiento` (comportamiento existente).
- `ultimo_salario_diario_registrado` (opcional, decimal string|null): se conserva en `modalidades_seguimiento`.
- No acepta `fase_id` ni campos de avance manual.

Efectos al cambiar estatus:
- Actualiza `etapas_tramite.estatus_id` (y avance/fechas según reglas compartidas).
- Registra historial en `etapas_tramite_historial`.
- Reutiliza reglas compartidas de avance (`calcularAvance`), reactivación (`esReactivacion`), fecha completada, y reapertura de avisos en reactivación.
- Para transición a En proceso* con avance previo fuera de rango, usa `avance_min` del catálogo `estatus_tramite` (fallback `AVANCE_EN_PROCESO_MIN`).
- Bloqueo por cliente (FOR UPDATE) y bloqueo de fila de etapa (FOR UPDATE) dentro de transacción.

## Respuesta de seguimiento (resumen)
Cada modalidad seleccionada expone:
```json
{
  "modalidad": "modalidad_10",
  "etapa_tramite_id": "uuid",
  "estatus": { "id": 4, "nombre": "En proceso asesor" },
  "avance_porcentaje": 20,
  "fecha_compromiso": null,
  "fecha_completada": null,
  "accion_a_realizar": null,
  "fecha_cita_imss": null,
  "ultimo_salario_diario_registrado": null,
  "motivo_cierre": null,
  "creado_el": "...",
  "actualizado_el": "...",
  "creado_por": null,
  "actualizado_por": "...",
  "auditoria_historica_sin_autor": false
}
```
- `estado_general` del cliente (a nivel aplicación): `CANCELADO` | `FINALIZADO` | `PENDIENTE` | `EN PROCESO` | `null`.
  - CANCELADO: todas las modalidades aplicables canceladas.
  - FINALIZADO: todas finalizadas o canceladas y al menos una finalizada.
  - PENDIENTE: todas Por iniciar.
  - EN PROCESO: cualquier otra combinación válida.
  - `No aplica` excluido del cálculo; Bloqueado/Detenido no terminales; `null` si no hay modalidades aplicables consideradas.

## Reglas conservadas
- No se reinician modalidades ya asignadas; guardar misma selección es idempotente (asegura etapa Por iniciar si falta).
- No se eliminan clientes/documentos/asignaciones por Bloqueado/Cancelado/Detenido.
- Cita IMSS y salario conservados.
- Operaciones documentales de Modalidades sin cambio funcional.
- Seguridad: JWT + `RolesGuard` + `@Roles('asesor')`, pertenencia del cliente al asesor.
