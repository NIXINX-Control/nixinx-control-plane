# COM-LIFE-07 — adecuación de identidad y licencia por establecimiento

Estado: CANDIDATE_DESIGN_ONLY. 29-nov-2026. El propietario responde «si» a preparar adecuación en borrador reutilizando siteId, preservando licencias existentes y sin modificar producción. No autoriza migración, grants, endpoints, licencias, Stripe, ni ejecución P03. Referencias rectoras: Charter §26.6 y §26.7, [arquitectura ratificada](https://github.com/NIXINX-Business-Transformation/nixinx-dwh/blob/main/docs/fdv/architecture/NIXINX_ENTERPRISE_ARCHITECTURE_20261129.md), FDV #369 y Comercial #42.

## Evidencia de la base, no inventario de datos reales
Control main 68aa636cb25d29812238b3e01aa9532ab162ef99: src/app/api/admin/route.ts crea tenants y licenses con ID histórico tenantId_appId; src/lib/lifecycle.ts contiene la máquina de estados y accessDecision; src/app/api/entitlements/route.ts consulta tenantMembers por tenant/UID y licencia histórica. src/lib/service-entitlement.ts admite siteId opcional y comprueba installation.siteId cuando se proporciona; src/lib/corporate-production-entitlement.ts rechaza siteId para el piloto productivo. src/lib/client-provisioning.ts conserva jurisdicción/legalIdentifier y legalKey exacto, no certificación legal; precheck tenant-identity solo verifica disponibilidad local. No se ha acreditado aquí un catálogo canónico de establecimientos ni su ausencia exhaustiva. Comercial mantiene perfiles/acrónimos por UID y checkout app/price; no constituyen pertenencia jurídica ni siteId. No equiparar HTL/HTW/HTFT (empresas independientes) con sedes de una misma empresa.

## Contrato lógico propuesto — no esquema físico aprobado
| Dimensión | Autoridad / criterio |
|---|---|
| tenantId | Empresa jurídica contractual verificada; preservar valor y mayúsculas históricas. |
| siteId | Establecimiento operativo estable dentro del tenant, explícitamente verificado y activo; no derivar de domicilio, acrónimo, marca, UID, hostname o ID de proveedor. Reutilizar campo del contrato existente. |
| appId | Aplicación publicada y registrada en catálogo Control. |
| unidad de licencia | Tupla exacta (tenantId, siteId, appId), con módulos, vigencia, grace y suspensión individual; reutilizar máquina de estados actual. |
| unidad comercial | Misma tupla más referencia de pedido/ítem contratado y evidencia Stripe/política de PI; no cobrar ni calcular desde Control. |

La identidad de una sede es relativa al tenant. Dos empresas pueden usar el mismo siteId sin compartir derechos. Dos sedes de una empresa pueden contratar la misma app y conservar cobro, vigencia y autorización independientes. La infraestructura compartida por empresa/app no equivale a compartir licencia. No cambiar formato de hostname ni requerir instalación separada por sede si no existe necesidad técnica.

## Compatibilidad y selección fail-closed
- Los registros legacy tenantId_appId, IDs CTY/HTL/HTW y los endpoints productivos permanecen intactos. No rekey, backfill, clonación, baja ni conversión automática. No presumir una sola sede porque exista una sola licencia.
- Para una futura operación expresamente por sede, exigir identidad tenant/site/app exacta, pertenencia y estado activo acreditados por la fuente canónica Control, vínculo de instalación verificado y autorización del actor/servicio para esa sede y operación. Si falta dato, está revocado, hay conflicto o existe evidencia ambigua, denegar/reconciliar; no usar licencia legacy como fallback.
- La ruta legacy sin siteId se conserva únicamente para el alcance existente; no ampliarla a sedes nuevas ni permitir que omitir siteId eluda una decisión por sede. Antes de montar rutas nuevas, demostrar que el contexto servidor distingue inequívocamente el alcance legacy permitido del alcance por sede; no confiar en omisión/elección del cliente.
- No concatenar tuplas sin delimitación inequívoca: los IDs históricos permiten guiones bajos. Seleccionar una representación física inyectiva, versionada y no colisionante con claves existentes tras inventario real; no aprobar todavía nombre de colección, índice o clave. Reutilizar licenses y el catálogo canónico donde sea viable; cualquier extensión de persistencia requiere diseño/revisión explícitos.
- Control verifica autorización y estado técnico; PI certifica titularidad, condiciones, política y evidencia de operación comercial; Stripe autoridad financiera. Control no recotiza, recobra ni revalida la transacción financiera. Provisionador solo actúa con orden de Control si existe cambio real de infraestructura. Suspensión/reactivación ordinaria por licencia, sin reinstalar.
- La autorización humana debe respetar tenant y sede. El rol de operador CRMDE no concede licencia ni permisos Control. No registrar nuevas cuentas ni conceder accesos.

## Matriz de aceptación previa a integración
| Caso sintético | Resultado requerido |
|---|---|
| Licencia histórica existente, ruta legacy permitida | Mismo resultado actual; ninguna mutación. |
| Operación nueva sin sede o sin identidad canónica | Bloquear/revisión; no crear licencia. |
| Misma empresa, sede A activa y B suspendida, misma app | A y B deciden por separado; B denegada. |
| Sede B sin licencia, A activa | B denegada, sin fallback. |
| Dos empresas con siteId igual | Aislamiento por tenant; no acceso cruzado. |
| Actor con pertenencia solo A solicita B | Denegar, aunque exista licencia B. |
| Instalación/hostname o sede no concordante | Denegar. |
| Sede deshabilitada o estado ambiguo | Denegar. |
| Módulo no contratado, vigencia expirada o suspensión efectiva | Reusar reglas lifecycle con registros exactos; denegar según política vigente. |
| Petición por sede omite siteId para usar legacy | Denegar; ruta legacy no es escape. |
| Repetición de operación comercial idéntica | Misma correlación; no duplicar licencia, cobro o instalación. |
| Claves potencialmente colisionantes por delimitadores | No resolver como mismo registro. |

Estos son criterios de prueba futuros, no pruebas ejecutadas ni certificación. 

## Orden y gates
1. Inventario read-only, acotado y sin PII: identificar catálogo/autoridad de sedes existente (si existe), tenant/legal binding, licencias, instalación y referencias de membresía; no inferir ausencia de una búsqueda textual. Resolver IDENTITY-GLOBAL-01 (reserva concurrente común, sin tercer directorio) antes de crear identidad nueva.
2. Proponer vínculo explícito sede–tenant–app–ítem, contratos de nueva operación y estado de entrega/ack/replay. Conservar pedido y outbox v1; no duplicar productor. Elegir evolución de persistencia e índices solo después de inventario y aprobación aplicable.
3. Diseñar resolver puro/negativos y pruebas de compatibilidad con lifecycle actual; no montar ni ampliar rutas antes de validar fuente canónica, autorización efectiva, y separación legacy/nuevo.
4. CI/review exactos, seguridad, aceptación de contrato y autorización expresa de cualquier cambio de producción. El gate CRM_PRODUCTION_BRANCH_GUARD_PENDING y WIF/Jira no cambian. P03 sigue suspendido; sin PLAN/APPLY ni nuevas licencias, Stripe Live, gastos o infraestructura.

Este documento no modifica arquitectura, políticas, reglas Firestore, IAM, API ni base de datos. No se modifica código de producción ni se ejecuta un deployment. La rama de diseño deshabilita el despliegue automático exclusivamente para sí misma.

## Readback e hipótesis de persistencia — 29-nov-2026

El propietario aportó tres vistas de Firestore (default) de Control. Evidencia acotada: diez colecciones raíz visibles, sin catálogo raíz de establecimientos; un tenant existente con createdAt, name y status, sin subcolección visible; dos licencias históricas visibles, una de ellas activa, sin siteId, con vigencia indefinida y sin suspensión. Una instalación Corporate existente no muestra siteId. No se inspeccionaron credenciales, no se hicieron escrituras. No se acredita ausencia exhaustiva de subcolecciones ni titularidad jurídica. Los IDs y documentos concretos se registran en la FDV, no se reproducen aquí.

### Opción preferida para evaluación (no crear todavía)
Conservar `tenants/{tenantId}` como registro maestro y `licenses/{legacyId}` intacto. Extender bajo el tenant existente con una subcolección candidata `sites/{siteId}`, y bajo cada sede una subcolección candidata de licencias con clave exacta appId. Ejemplo sintético de ruta: `tenants/empresa-a/sites/sede-a/licenses/corporate`. Es un diseño de alcance, no dos catálogos paralelos ni una ruta ya existente; no se crea ninguna colección ni documento en esta etapa. Si se acredita un catálogo canónico previo, reutilizarlo y ajustar la propuesta antes de aprobar persistencia. No duplicar el registro de empresa. La ruta jerárquica separa componentes sin concatenarlos, conserva el namespace legacy y permite mismo siteId en empresas distintas.

Alternativa evaluada: almacenar nuevas licencias por sede en la raíz licenses usando un ID versionado. Actualmente las operaciones administrativas listan la raíz y consultan por tenantId/appId; mezclar documentos de semántica diferente expone a interpretaciones erróneas y colisiones, además de cambios de UI y mantenimiento. No seleccionarla sin auditar y adaptar todos los consumidores. La opción jerárquica tampoco es un cambio transparente: los lectores, transiciones, suspensión de tenant/app, auditoría y procesos de vencimiento deben incluir explícitamente el nuevo alcance. No usar consultas collectionGroup indiscriminadas; podrían alcanzar ambas formas. No crear una segunda máquina de estados ni replicar licencias como sombra.

Campos lógicos candidatos de sede: siteId (ID de documento), tenantId (vínculo exacto si se materializa), nombre operativo, estado y evidencia de vinculación jurídica verificada. No fijar todavía formato de evidencia, fechas, dirección, ni nuevos campos físicos. Licencia por sede reutiliza lifecycle, módulos, vigencia, grace y suspensión; la prueba de autorización debe reconciliar tenant/site/app/actor/instalación. La transición de tenant o app a estado no activo bloquea ambos tipos de licencia; una suspensión de sede no alcanza sedes hermanas. No derivar sede a partir del acrónimo de empresa ni adoptar identificador operativo automáticamente. No permitir que un cliente con rutas por sede obtenga autorización omitiendo siteId.

### Gates antes de implementación o activación
- IDENTITY-GLOBAL-01: decidir reserva común y verificación jurídica entre Comercial y Control, sin tercer directorio; no implementar alta ni vinculación automática todavía.
- Acreditar todos los consumidores de licencias (incluidos administración, autorización humana y M2M, vencimientos y suspensión) y el modelo de autorización de instalaciones compartidas. Probar propagación de bloqueos y revocación, no solo resolución de ruta.
- Definir cómo se selecciona y verifica la sede en PI antes de reservar/cobrar; la deduplicación y el orderId actuales por UID/app no soportan una nueva sede con la misma app. El vínculo app/price/item de Comercial #42 es parcial; no habilitar checkout multisede ni inferir contratos históricos.
- Proponer interfaz de CRUD de sedes dentro de Clientes en Control y operación por sede; no montar endpoints ni UI. Confirmar alcance y fuente de verdad antes de crear datos.
- Mantener diseño y revisión aislados, sin deploy, sin migración, sin P03 y sin costos adicionales. No certificar tests de aceptación ni existencia de registros nuevos.
