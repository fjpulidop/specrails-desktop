# Diagnostica un problema con evidencias {#telemetry}

Un buen informe de problema identifica la versión de la aplicación, la operación afectada y el fallo observable sin exponer datos del proyecto que no vengan al caso.

## Recoge el estado relevante

Anota tu sistema operativo, la versión de Specrails, el proveedor de IA, la misión o la Spec, el paso que falló y el error exacto. Si la app parece vacía, mira primero la barra de estado: puede que solo haya perdido su servidor local, y tus datos siguen ahí.

En el caso de una Spec, anota su número, su estado y lo que dice su panel en **Última verificación** y **Lo que hizo el supervisor**. Conserva su checkout y su rama hasta entender el fallo. En problemas del navegador, di si usabas la app nativa o la versión de navegador.

## Guarda un informe del problema

**Informar de un problema** guarda un ZIP en tu ordenador; no se sube nada. Ábrelo desde **Ajustes ▸ Acerca de**, desde el aviso tras una parada del servidor, o escribiendo *informar de un problema* en la paleta de comandos. Antes de guardar, la ventana lista cada archivo y muestra su contenido. Consulta [si el servidor local se detiene](9-server-recovery-and-problem-reports.md#report-a-problem).

## Registro de acciones de agentes

**Ajustes del proyecto ▸ Auditoría de agentes ▸ Registro de acciones de agentes** guarda un log de lo que los agentes leyeron, escribieron, ejecutaron, llamaron por MCP o descargaron en este proyecto, incluida cada acción que bloqueó la [política de seguridad de agentes](../building/6-agent-safety-policy.md). Elige cuántos días conservarlo. Nunca se guardan los contenidos de los archivos ni los valores del entorno. No se envía nada a ningún sitio.

## Comparte un informe acotado

Quita las credenciales, los tokens de sesión y el código fuente que no venga al caso de los logs o las capturas. Envía los pasos que reproducen el problema, y lo que esperabas, a través del [gestor de incidencias](https://github.com/fjpulidop/specrails-desktop/issues) del proyecto.
