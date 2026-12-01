# Cambios

## 2.0.0 — 2026-11-26

### Nuevo diseño
- Estética de tablero de concesionario: columna lateral oscura tipo panel de instrumentos con un acento ámbar (luz testigo) para el área elegida, los filtros activos y la solapa abierta; tipografía Barlow y Barlow Semi Condensed (incluidas en `vendor/fonts`, sin servicios externos), números con cifras tabulares, más aire entre bloques y etiquetas sin mayúsculas.
- Menos información junta: el resumen pasa a la solapa **Resumen** (la primera); la carga de reportes queda en una línea de estado con el botón **Cargar reportes**; las solapas quedan fijas arriba, sin emojis; la explicación de la gestión de reclamos se despliega con "Cómo se mide".
- Gráficos con la tipografía y los grises del tema. Prueba de humo en navegador actualizada al tablero actual.

### Áreas Postventa y Ventas
- **Pantalla de inicio para elegir el área** (Postventa o Ventas) antes de cargar bases; después se cambia con los botones de arriba. Cada área tiene sus propias bases, filtros y solapas.
- **Ventas:** se cargan el Control de Encuestas, los Motivos de Reclamos y el Circuito Integral 0km. En los motivos se separan las tipologías que vienen juntas, se arreglan los acentos mal codificados y se reacomodan las filas cuyo comentario quedó corrido a otras columnas. Del circuito no se leen DNI, domicilio, teléfonos, email ni fecha de nacimiento.
- En Ventas la unidad es el **interno** (no la orden): las tarjetas, tablas y ventanas cuentan y muestran internos. "Taller" pasa a "Sucursal" y "Por Asesor" a "Por Vendedor".
- Etapas propias de Ventas (plazos y turno de entrega, estado de la unidad, información al cliente, atención comercial, precio, pagos y créditos, trámites y patentamiento) y vocabulario del control de tipificación para ventas.
- Filtro **Canal de venta** (TRADICIONAL, PLAN DE AHORRO, ESPECIAL, 0KM PATENTADO, USADO): columna "Tipo de Venta" del control de encuestas, con la cantidad de operaciones de cada canal; los motivos de reclamo y las unidades del circuito toman el canal de su operación.
- Solapa **⏱️ Circuito 0km**, ficha de la unidad en el buscador y **productividad por analista**.

### Informe de gestión
- **Control de productividad de encuestas** en la solapa Productividad, con el formato del informe de gestión: ejecutivo × marca × unidad de negocio (en Ventas, el canal; en Postventa, Servicios), productividad = completadas ÷ asignadas, brecha al 75% y estado (OK, A REVISAR desde 50%, CRÍTICO), resumen por persona e indicador general. El ejecutivo se asigna por marca y se edita en pantalla. Se descarga en Excel.
- La solapa **Productividad de encuestas** muestra Ventas y Postventa juntas en las dos áreas (marca y fechas filtran ambas; sucursal o taller y canal, solo su área).

### Gestión de reclamos (trazabilidad)
- Solapa **🛎️ Gestión de reclamos** en Ventas y Postventa. Cada encuesta completada con puntaje distinto de 5 es un caso con cuatro etapas: **carga → derivación → gestión → cierre**.
- La base es la **carga del reclamo** ("Fecha Ultimo Estado": cuándo la encuesta quedó completada). Plazo de **24 horas hábiles** para gestionar: hasta el final del día hábil siguiente (sin sábados, domingos ni feriados nacionales 2026); cumple si hubo derivación o gestión. El cierre se mide aparte.
- Ficha del caso con línea de tiempo y bitácora. **Derivar** (fecha y hora, a quién, observaciones), **Gestión** (qué se hizo, quién y cuándo), **Cierre** (resultado, quién cerró, observaciones; se puede reabrir) y notas; siempre queda quién registró.
- Recorrido del reclamo (embudo con medianas de días hábiles por etapa), antigüedad de los casos abiertos, cumplimiento por marca (Volkswagen primero; la bandeja arranca en VW), por responsable y por taller o sucursal.
- Bandeja por urgencia con filtros, **👤 Mis casos**, **🔥 1 a 3**, **♻️ reincidentes** (mismo cliente o vehículo con otros reclamos) y **📋 Copiar resumen del día** para WhatsApp o mail. Excel con cada etapa y la bitácora.
- La bitácora se guarda en la pestaña "Gestion Reclamos" de la hoja y se comparte; si dos personas registran en el mismo caso, se suman las dos acciones. Ventas suma las gestiones y el estado de resolución del reporte de motivos.
- "Seguimiento desde": los casos anteriores sin registro no cuentan como vencidos.
- **🛠️ Módulo oculto de administración** (Ctrl+Alt+A o `#admin`, con clave de administrador validada por el script): corregir la fecha de carga, corregir la fecha de una acción, borrar acciones y anular o restaurar casos. Cada corrección queda en la auditoría del caso con quién, cuándo y motivo; el script rechaza las que lleguen sin la clave.
- **🔔 Alerta de primera instancia** desde que se carga el reclamo hasta que se registra la derivación, la gestión o el cierre. En el tablero: aviso fijo arriba en las dos áreas y en todas las solapas (vencidos, vencen hoy, a tiempo; por área y VW), número en la pestaña del navegador, avisos de escritorio cuando entra un reclamo nuevo y acceso directo a la bandeja filtrada ("⏳ Sin primera instancia"). Por mail: el script de la hoja revisa cada hora y un minuto después de cada carga de encuestas y avisa de los reclamos nuevos sin primera instancia, con un resumen diario desde las 9 de vencidos y que vencen hoy (destinatarios y marcas se configuran en el tablero; se activa una vez con `activarAlertas()`).

### Reclamos más claros
- El bloque de reclamos explica de dónde sale cada número: de las encuestas completadas con puntaje distinto de 5, cuántas tienen motivo cargado en el detalle y cuántas no (cargadas como "Cliente sin Reclamo", sin tipificar o fuera del detalle), y cuántas pusieron 5 pero dejaron un motivo de reclamo. Cada tarjeta abre la lista.
- **% Reclamos** cuenta solo encuestas completadas (antes sumaba puntajes de otros estados, como encuesta presencial).
- "Sin tipificar" ya no cuenta como motivo de reclamo.

### Postventa
- Base **Pasos por taller** y **ficha por vehículo** (buscador por patente): visitas, encuesta y reclamos de cada una.
- Solapas nuevas: **Servicio vs Garantía**, **Análisis de verbatims** (debilidades por etapa, oportunidades, control de tipificación), **Evolución y marcas** (reemplaza a Sentimientos, Marca, Temporal y Comparativa) y **Productividad de encuestas**.
- Se quita la clasificación automática Wow / Dolor, que daba resultados falsos.
- Tasa de respuesta, NPS y LVS por asesor y por técnico; tooltip del ranking de asesores corregido.

### Todo el tablero
- Filtros en una columna a la izquierda, que se aplican solos al elegir; selectores con casillas y búsqueda.
- Clic en cualquier barra, punto, fila o tarjeta abre los casos que hay detrás; tabla desplegable bajo cada gráfico; descargas en Excel.
- Tarjetas de sin contacto y 🔥 hot alerts (1 a 3) con desglose por taller y asesor; estados de encuesta clicables.
- Datos guardados en **Google Sheets** mediante un Apps Script con clave (`apps-script/`). La hoja es un historial: cada reporte subido se suma a lo guardado sin duplicar registros y nunca se guarda sin haber leído antes la hoja.
- **Multi persona:** el script une cada guardado con lo que ya tiene la hoja (guardados simultáneos sin pisarse, con espera y reintento si está ocupada); aviso **Actualizar** cuando otra persona guardó datos nuevos; enlace **Copiar enlace para otra PC** para conectar sin escribir la clave; asignación de ejecutivos compartida en la hoja.


## 1.0.0 — 2026-11-19

Reemplaza el tablero anterior de CX ("Encuestas de Satisfacción — VW", recuperable desde el historial de git) por el tablero multimarca. Reorganiza el tablero (antes un único HTML, v24) sin cambiar resultados: la versión nueva se verificó contra la anterior con reportes reales y da idénticos KPIs, tablas y gráficos en todas las solapas.

- Código separado en `index.html`, `css/` y `js/` por responsabilidad (una vista por solapa).
- Criterios de negocio concentrados en `js/config.js`.
- Librerías incluidas en `vendor/` con versión fija: no depende de CDNs ni de internet.
- Solapas conectadas por eventos en lugar de `onclick` en el HTML.
- Eliminado código y estilos sin uso.
- Datos de ejemplo integrados anonimizados y CSV de ejemplo ficticios en `data/ejemplo/`.
- Pruebas unitarias, prueba en navegador y GitHub Actions, con control para que no se suban datos reales.

### Funcionalidad incluida (historial previo, v5 → v24)

- Carga simultánea de reportes de encuestas y de detalle de tipologías, con detección automática y soporte UTF-8 / Latin-1.
- Reclamos agrupados por tipo y subtipología, ordenados de mayor a menor.
- Análisis de verbatims: puntos de dolor, positivos y wow, resumen CX por cliente y temas agrupados.
- Cruce de encuestas vs reclamos por dominio y fecha.
- Solapa por asesor: ranking, experiencias agrupadas y coaching ordenado por LVS.
- Indicadores: encuestas generadas y completadas, % de reclamos, LVS, NPS (incluye FORD y los rangos de VW), puntuación 4 y tasa de respuesta por asesor.
- Filtro por taller en todas las solapas.
