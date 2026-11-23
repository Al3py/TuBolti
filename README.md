# TuBolTi 2.0

Aplicación PWA personal para registrar jornadas, viajes, combustible y rentabilidad como conductor.

## Funciones

- Registro de jornadas, horarios, odómetro, kilómetros sin pasajeros, bonificaciones, propinas y costos.
- Registro del efectivo inicial destinado a dar vuelto. Este importe es informativo y no se contabiliza como ingreso ni ganancia.
- Registro individual de viajes con importe, método de pago, propina, kilómetros con pasajero y estado del aire acondicionado.
- Total de propinas calculado desde los viajes detallados; cuando no hay viajes detallados, se utiliza el importe manual de la jornada.
- Cálculo de kilómetros totales, con pasajero y sin pasajero.
- Reserva de mantenimiento calculada sobre todos los kilómetros recorridos.
- Comisión configurable y posibilidad de ingresar comisión real.
- Registro de cargas de combustible por litros + precio por litro, o monto total + precio por litro. La aplicación calcula el dato faltante.
- Distribución porcentual de ganancias opcional. Al cambiar porcentajes o desactivarla, se recalculan las asignaciones automáticas de todas las jornadas; los gastos registrados se conservan.
- Registro de gastos por fondo.
- Exportación de jornadas CSV y respaldo/restauración JSON.
- Persistencia local con IndexedDB y caché PWA.
- Código separado en funciones y bloques legibles, sin dependencias externas.

## Cálculos principales

- Km totales: diferencia de odómetro final e inicial, cuando ambos están disponibles. Si no hay odómetro, se suman km con pasajero y km sin pasajero.
- Km con pasajero: suma de los kilómetros declarados en cada viaje. Si no hay viajes detallados, se estima como km totales menos km sin pasajeros.
- Km sin pasajero: kilómetros de búsqueda, espera con desplazamiento y reposicionamiento declarados en la jornada.
- Mantenimiento reservado: km totales × importe configurable por km.
- Ganancia operativa: facturación + bonificaciones + propinas − comisión − combustible asignado a la jornada − mantenimiento reservado − otros costos.
- El efectivo inicial para vuelto no se considera facturación, ingreso ni ganancia.
- Con viajes detallados, las propinas de la jornada se calculan sumando las propinas de los viajes, para evitar duplicarlas con el campo manual.

## Distribución de ganancias

La distribución automática es opcional. Si está activa, los porcentajes deben sumar 100%. Al cambiar los porcentajes, se reconstruyen las asignaciones de ingresos de cada jornada. Los movimientos de gastos (salidas) se mantienen. Si se desactiva, se eliminan las asignaciones automáticas, pero no los gastos ya registrados.

## Combustible

Ingresá precio por litro y uno de estos datos:
- Litros cargados: la app calcula el monto total.
- Monto total pagado: la app calcula los litros cargados.

Si se ingresan litros y monto, el sistema conserva ambos y deriva el precio unitario efectivo.

## Actualización desde la versión anterior

Se conserva el mismo nombre de base IndexedDB para que la instalación existente pueda seguir leyendo los registros anteriores. Los nuevos campos se agregan sin borrar datos. Como siempre, exportá un respaldo JSON antes de actualizar la aplicación.

## Cómo probar

1. Descomprimir el ZIP.
2. Servir la carpeta desde un servidor local o HTTPS. `file://` no permite IndexedDB/PWA de forma fiable.
3. Para desarrollo local, ejecutar desde esta carpeta: `python -m http.server 8000`.
4. Abrir `http://localhost:8000` en el navegador.
5. En Android, publicar la carpeta en un hosting HTTPS y abrirla en Chrome; elegir "Instalar aplicación" o "Añadir a pantalla de inicio".

## Limitaciones

- No integra la API de Bolt ni importa viajes automáticamente.
- Los registros viven en el almacenamiento del navegador/dispositivo. Exportá respaldos periódicamente.
- Las cargas de combustible no se imputan automáticamente a jornadas: el costo de combustible de cada jornada sigue siendo un dato manual.
- Para publicar y usar offline, requiere primera carga desde HTTPS; el service worker no funciona con `file://`.
- TuBolTi es una herramienta personal y no es un producto oficial ni está afiliada a Bolt.


## TuBolTi 2.1

Incluye indicador de propinas en dashboard, correcciones del cálculo de combustible al ingresar los tres valores, y distribución de ganancias por topes objetivos de fondos con excedente automático a ahorro. Se conserva la alternativa de porcentajes.
