# Diagnostica un problema con evidencias {#telemetry}

Un buen informe de problema identifica la versión de la aplicación, la operación afectada y el fallo observable sin exponer datos del proyecto que no vengan al caso.

## Recoge el estado relevante

Anota tu sistema operativo, la versión de Specrails, el proveedor de IA, la ejecución o la misión, el paso que falló y el error exacto. Si la app parece vacía, mira primero la barra de estado: puede que solo haya perdido su servidor local, y tus datos siguen ahí.

En problemas de entrega, identifica el repositorio, la rama y la acción. Conserva los cambios locales y los worktrees hasta entender el fallo. En problemas del navegador, di si usabas la app nativa o la versión de navegador.

## Guarda un informe del problema

**Informar de un problema** guarda un ZIP en tu ordenador; no se sube nada. Ábrelo desde **Ajustes ▸ Acerca de**, desde el aviso tras una parada del servidor, o escribiendo *informar de un problema* en la paleta de comandos. Antes de guardar, la ventana lista cada archivo y muestra su contenido: versiones y sistema operativo, ajustes de la app sin secretos, logs del servidor, paradas inesperadas y momentos en que la app no respondía. Los tokens, claves, contraseñas y credenciales en URL se ocultan y tu carpeta personal aparece como `~`, pero lee los archivos antes de compartirlos: aun así puede aparecer el nombre de un proyecto o de un archivo.

## Si el servidor local se detiene

Specrails lo reinicia solo y te dice por qué se detuvo. Consulta [si el servidor local se detiene](9-server-recovery-and-problem-reports.md).

## Comparte un informe acotado

Quita las credenciales, los tokens de sesión y el código fuente que no venga al caso de los logs o las capturas. Envía los pasos que reproducen el problema, y lo que esperabas, a través del [gestor de incidencias](https://github.com/fjpulidop/specrails-desktop/issues) del proyecto.

## Telemetría del pipeline

La telemetría del pipeline registra en local trazas, métricas y logs de los trabajos de pipeline en cola, en el formato estándar OpenTelemetry. Está activada por defecto en los proyectos sin una elección guardada; desactívala en **Ajustes del proyecto ▸ Telemetría ▸ Telemetría del pipeline**. Cuando un trabajo tiene telemetría, el botón **Exportar diagnóstico** de la página del trabajo descarga un ZIP con sus metadatos, señales, log y un resumen legible. Las ejecuciones de loops y las misiones no se registran. No se envía nada a ningún sitio.

La misma sección tiene el **Registro de acciones de agentes**: un log de lo que los agentes leyeron, escribieron y ejecutaron en este proyecto. Elige cuántos días conservarlo; puedes exportarlo desde un trabajo o desde la revisión. Nunca se guardan los contenidos de los archivos ni los valores del entorno.

## Evidencias de finalización

Cada ejecución de un loop conserva su propio resultado, con o sin telemetría. Muestra por separado si la ejecución terminó, si se aceptó el trabajo y qué se entregó. Consulta cómo [leer el resultado de la implementación](../pipeline/2-the-job-detail-view.md).
