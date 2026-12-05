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

## IDENTITY-GLOBAL-01 — contrato de autoridad y reserva candidato (29-nov-2026)

Lectura de Comercial main 47f6984b1efa5f7b23a668a978d10116630a850c: perfil y acrónimo se reservan en una sola transacción local de nixinx-bt (commercial_profiles/{uid}, commercial_acronyms/{acronym}); la consulta previa es read-only y solo local. El claim contiene UID, no titularidad jurídica verificada. Control main 68aa636cb25d29812238b3e01aa9532ab162ef99: tenant-identity GET solo preflight read-only sobre tenants, clientProvisioning, tenantDnsSlugs, configurations, appInstallations; alta admin y expediente preliminar tienen transacciones propias. El helper assertTenantDnsIdentity exige coherencia tenant.dnsSlug/registry. Registro DNS actual se difiere a instalación autorizada, no usar ni alterar su significado para reservar prospectos. No hay transacción atómica entre ambos proyectos Firestore; consultar uno antes de escribir en otro no elimina carrera. No ampliar endpoint financiero ni reutilizar sus credenciales para esta operación.

### Propuesta de autoridad (no implementación ni ratificación)
Control debe ser el árbitro único de disponibilidad/reserva del namespace de cliente; PI origina solicitud autenticada y conserva su perfil/claim local como proyección comercial reconciliable. No crear un tenant activo por registro de prospecto ni confundir reserva de nombre con identidad jurídica, contrato, licencia o autorización de datos. Usar el expediente/registro existente de Control donde su semántica lo permita; no apropiarse de clientProvisioning (tiene requisitos de app y P03) ni tenantDnsSlugs (binding DNS de tenant activo) para otro fin. La evaluación de una extensión mínima del catálogo existente, con registro de reserva separado del estado de tenant, requiere aprobar persistencia y auditoría; no se decide ni crea colección/clave física aquí. No tercer directorio de empresas. Un único punto de arbitraje para **todas** las rutas futuras (alta PI, alta admin, intake nuevo); ninguna ruta puede omitirlo. Conservar las altas históricas y operaciones de perfil existentes; no autoadoptar claims ni normalizar IDs históricos.

### Protocolo lógico
1. Antes del corte, inventario completo y acotado de claims locales PI y namespace Control (IDs y estado, sin UID/PII expuesto); detectar coincidencias case-insensitive y conflictos jurídicos; solo read-only. Una coincidencia de acrónimo no prueba que sea la misma empresa. Reservar/migrar históricos solo mediante plan y aprobación, nunca backfill automático. Revisar titularidad contractual y autorizaciones por compañía aparte (BILLING-IDENTITY-01). 
2. PI backend autentica actor y valida nombre bajo política actual ASCII lower-case 2–35; operación idempotente ligada al actor autorizado, tenant candidato y payload canónico. Preflight informativo no garantiza disponibilidad. Control verifica identidad independiente del workload y autorización de operación; ningún browser escribe en Control. No reutilizar WIF/secret de CRM, piloto o Stripe, ni habilitar credenciales sin gate.
3. Una transacción en **la misma autoridad** adjudica el nombre normalizado a una sola operación; colisión devuelve conflicto sin exponer al titular. Un replay exacto retorna el resultado previo, otro actor o payload diferente no adquiere ni modifica reserva. Revalidar catálogo/colisiones en la propia transacción. No liberar automáticamente reservas por timeout ni permitir reutilización de históricos; resolución explícita de pendientes y política de retención por aprobar.
4. PI persiste su proyección y correlación en transacción local después de confirmación; si pierde respuesta o falla escritura, recupera la misma operación en Control, no crea otra reserva ni otro tenant. La autoridad no se revierte por fallo de proyección. Sin confirmación verificable no crear nueva identidad comercial ni cobrar. Separar reservas de nombre de vinculación jurídica, sede y licenciamiento. No imponer bloqueo productivo actual mediante este borrador.
5. Solo después de verificación jurídica y autorización expresa se vincula la reserva al tenant estable; no concede licencia ni inicia P03. Vinculación de otro usuario/empresa exige membresía explícita. Entrega comercial certificada y decisión técnica siguen la arquitectura ratificada.

### Pruebas de aceptación futuras
Carrera PI vs Control mismo nombre (un ganador); carrera PI vs PI; replay exacto tras timeout; mismo identificador idempotente con actor/payload diferente (rechazo); histórico HTL vs htl (bloqueo de nueva reserva sin cambio del ID); proyección PI fallida (reconciliación del mismo resultado); servicio/actor no autorizado; inventario incompleto o indisponibilidad (fail closed para altas nuevas); coincidencia de nombre legal sin evidencia (no autoasociar); reserva no otorga licencia ni acceso. No afirmar concurrencia real con pruebas puras: exigir pruebas transaccionales aisladas y E2E autorizadas antes de corte.

Pendiente: elección/ratificación de autoridad y soporte físico tras inventario, autenticación M2M mínima, política de retención/recuperación y plan de transición que cierre todos los escritores sin afectar usuarios existentes. No endpoint nuevo, colección, cambio IAM, despliegue, prueba financiera ni P03 en este incremento.

## Decisión ratificada por el propietario — 29-nov-2026: IDENTITY-GLOBAL-01

Prevalece sobre el estado «propuesta/no ratificación» anterior exclusivamente en cuanto a autoridad y flujo lógico. El propietario aprueba: «Me parece perfecto consolidarla, por favor, en todos los puntos necesarios en la FDV y y avanza, por favor» y solicita claridad del flujo. Control es autoridad única de identidad operativa, no único canal de origen. La captación, registro/login y perfil PI no crean un tenant operativo ni requieren adjudicación definitiva de identidad. CRMDE conserva prospectos/expedientes; PI (nixinx.com) origina contratación. La organización (nixinx.org) consume la misma identidad, sin otra alta o directorio maestro ni paso obligatorio de autorización.

1. PI formaliza contratación e identifica empresa jurídica y sede; solicita desde backend autenticado la identidad a Control al contratar. Si hace falta reservar nombre previamente, es una reserva diferenciada, no alta de tenant activo, licencia ni permiso.
2. Control adjudica o recupera transaccionalmente la identidad estable, con correlación idempotente y evidencia de vinculación jurídica; reutiliza la identidad existente solo si se acredita correspondencia y autorización. Conflicto/ambigüedad: revisión, sin autoasociar por acrónimo ni revelar titular.
3. Control devuelve tenantId y siteId cuando corresponda a PI, y pone la identidad a disposición de la organización por mecanismos autorizados; PI conserva referencia/proyección reconciliable. No segunda captura manual, ni nueva empresa por otra sede/app. La forma de notificación, persistencia y autenticación M2M queda por diseñar; no se impone nueva infraestructura.
4. PI certifica pago Stripe cuando corresponda, titularidad, condiciones, sede/app/ítem, política, fecha y correlación; entrega solicitud comercial mediante evolución del outbox existente. Control verifica autenticidad/integridad y autorización técnica, no repite la conciliación financiera.
5. Solo Control autoriza y emite comando al Provisionador cuando se requiere intervención técnica. PLAN/APPLY/VERIFY y evidencia correlacionada retornan a Control; este verifica, activa y gobierna licencias. Si basta transición de licencia, Control actúa sin Provisionador. Identidad por sí sola no activa licencia ni P03.
6. PI y organización consultan/proyectan estados autorizados; CRMDE puede vincular expediente sin gobernar la ejecución. Reintentos recuperan la operación anterior; fallo de proyección no revierte la identidad ni duplica pago, tenant, licencia o instalación.

Alta administrativa directa Control utiliza la misma autoridad, verificación e idempotencia, sin pasar obligatoriamente por CRM/PI; no bypass de requisitos comerciales aplicables. Preservar IDs/claims históricos hasta plan de transición aprobado. Antes de corte: inventario de escritores/claims, pruebas carrera/replay/aislamiento, vínculo jurídico y autorización, contrato de ack/conciliación, política de retención, diseño de soporte físico, CI/revisión y seguridad. No nuevos endpoints, colecciones, permisos, deployment, Stripe Live, activación Jira/WIF o P03. Ratificación de diseño no equivale a implementación ni autoriza migración/publicación.

## Contrato lógico PI–Control: IDENTITY-GLOBAL-01 / COM-LIFE-07 — 29-nov-2026

Estado: **DISEÑO CANDIDATO, NO MONTADO**. Autoridad y flujo ratificados por el propietario; nombres de operaciones, payload y resultados siguientes son candidatos lógicos, no rutas, colecciones, configuración ni autorización de ejecución. No modificar producción.

### Dos operaciones independientes; misma autoridad

| Operación lógica | Emisor y verificador | Condiciones / resultado |
|---|---|---|
| identity.resolve | PI backend autenticado → Control | Contratación formalizada; actor y vínculo jurídico/sede comprobados; creación o reutilización idempotente de identidad autorizada. Devuelve referencia opaca de operación y tenantId/siteId exactos únicamente al solicitante autorizado. No concede licencia. |
| commercial.submit | PI backend → Control, evolución del outbox existente | Identidad confirmada; operación comercial certificada por PI, evidencia Stripe cuando aplica, política y fecha efectiva, pedido/ítem y alcance tenant/site/app. Control autentica, valida integridad y autoriza técnicamente, sin recobrar ni repetir conciliación financiera. |
| technical.execute | Control → Provisionador | Solo cuando existe cambio técnico necesario; orden vinculada a solicitud autorizada y PLAN vigente. Evidencia PLAN/APPLY/VERIFY retorna a Control. |
| status.read | PI / Organización, según autorización | Consulta correlacionada, mínimo dato; CRMDE seguimiento sin autoridad técnica. |

Alta administrativa directa comparte arbitraje de identidad y controles comerciales aplicables. Reserva de nombre opcional, independiente del alta; login/perfil/prospecto nunca crean tenant activo. No exigir CRMDE como salto. Si no hay cambio técnico, Control gobierna licencia directamente según política aprobada.

### Correlación, autenticación y recuperación
- Identificador de solicitud estable, persistido por PI antes de transmitir; idempotencia vinculada a emisor autenticado, operación, actor/alcance autorizado y digest canónico versionado de payload. No derivar identidad jurídica, siteId ni autorización de email, UID, acrónimo o coincidencia de marca. Separar identidad de cuenta de identidad de empresa.
- Verificación independiente del workload y de la autorización del actor por operación; no aceptar cabeceras autoafirmadas, permisos CRM, credenciales financieras ni navegador como autoridad. Elegir M2M, custodia, audience, replay y revocación después de inventario/gate; no configurar nada aquí.
- Control arbitra todos los escritores dentro de una transacción de su autoridad, no mediante read-before-write cruzado; vínculo jurídico ambiguo queda en revisión. Repetición exacta devuelve mismo resultado; mismo ID con otro alcance/digest se rechaza; conflicto no revela al titular. Un resultado perdido se recupera por la misma correlación. Fallo de proyección PI no revierte ni duplica identidad. No cobrar si la identidad requerida no está confirmada y la política exige identidad previa; si ya existe pago, conservarlo y conciliar, jamás recobrar por timeout.
- Resultados lógicos candidatos: RESOLVED (identidad exacta y autorización), REVIEW_REQUIRED (ambigüedad), CONFLICT (sin datos de terceros), DENIED, RETRY_LATER (sin afirmar ausencia de efecto). ACK durable de recepción no equivale a autorización técnica, APPLY ni licencia activa. Consulta de estado siempre limitada al emisor/actor/alcance; no reintentar automáticamente una ejecución ambigua con ID nuevo.
- Antes de activar: inventario de escritores PI (perfiles/acrónimos, checkout y outbox) y Control (alta admin, expediente preliminar, registro DNS, instalaciones, licencias, consumidores de entitlement), incluyendo scripts y rutas alternativas. Reutilizar recursos existentes y separar reserva de binding DNS. Plan de transición con un solo árbitro, preservación de IDs legacy, reversión compatible y reconciliación explícita; sin backfill ni cambios de esquema aprobados aquí. Persistencia, retención, permisos e índices requieren evidencia y decisión.
- Pruebas futuras: carrera PI/PI y PI/admin, replay exacto tras pérdida de respuesta, digest/actor distinto, conflicto HTL/htl sin mutación histórica, proyección PI fallida, acceso cruzado, sitio equivocado, fuente indisponible, pago ya registrado, ACK sin APPLY, licencia sin intervención técnica, orden técnica sin autorización rechazada y fallo parcial recuperable. Pruebas puras no certifican transacciones ni runtime.

Siguiente incremento: inventario verificable de escritores/lectores y reconciliación de identidad histórica; seleccionar persistencia y M2M mínimos solo después de aceptación. Mantener #42/#84 y gates CRM/PI; sin nuevas contrataciones, rutas, migraciones, escrituras, Jira/WIF, Stripe Live o P03.
