# Instala y conecta tu proveedor

Instala Specrails, comprueba sus requisitos previos e inicia sesión en el proveedor que vas a usar antes de pedirle trabajo a un agente.

## Elige la aplicación

Descarga el instalador para tu equipo desde la [página de descargas](https://specrails.dev/download), que lista los instaladores publicados en [GitHub Releases](https://github.com/fjpulidop/specrails-desktop/releases/latest). Las versiones nativas son para macOS con Apple Silicon (`.dmg`) y Windows en x64 o ARM64 (`.exe`). La app nativa incluye el Node.js, npm y Git que necesita, así que un equipo recién estrenado normalmente no necesita nada más de Specrails.

La distribución npm sirve Specrails en el navegador y necesita Node.js 20.19+, Git y un CLI de proveedor con sesión iniciada:

```sh
npm install -g specrails-desktop
specrails-desktop start
```

Abre `http://127.0.0.1:4200`. Esto no instala la app nativa ni activa las ventanas de misión nativas independientes. Evita ejecutar ambas distribuciones en el mismo puerto.

En cualquier caso, Desktop es el único software de Specrails que instalas. La app nativa incluye Specrails Core, su motor; la distribución npm descarga ella misma la versión de Core correspondiente cuando prepara un proyecto.

## Completa la configuración

Instala y inicia sesión en al menos un proveedor compatible con su propio CLI, como Claude Code o Codex CLI. También puedes conectar un [motor local](../integrations/1-ai-providers.md) en su lugar. Specrails detecta los CLI instalados; si falta una herramienta necesaria, **Más información** muestra los comandos de instalación para tu sistema operativo, y puedes comprobarlo de nuevo sin reiniciar.

No hay que crear ninguna cuenta. Specrails se abre en Misión, y un tour guiado corto te lo enseña con tarjetas pequeñas. En la primera eliges el idioma y un aspecto claro u oscuro; **Saltar** lo termina en cualquier momento. Cuando añades un proyecto, Desktop usa Core para preparar sus archivos de flujo: no hay un paquete de Core aparte que instalar ni un comando que ejecutar, y Core no incluye una suscripción a ningún modelo.

Si vienes de Claude Code o Codex, empieza igual: un chat con tu repositorio. La segunda tarjeta cuenta lo que Specrails añade alrededor (trabajo aislado en paralelo, trabajo que avanza de noche, tu móvil, entrega como pull request); **Siguiente** continúa. El Tablero, las specs, los rails, Intent y los loops aparecen cuando resultan útiles, cada uno con una nota de una línea la primera vez que lo encuentras. Consulta el [glosario](9-glossary.md), o elige **Mostrar todo** al pie de la barra lateral para verlos ya.

Si la configuración indica que falta un runtime o que hay una actualización pendiente, resuélvelo en Desktop antes de lanzar implementaciones. **Ajustes ▸ Actualizaciones ▸ Specrails Core** muestra la versión de Core en uso y ofrece **Completar actualización** tras una actualización interrumpida; no intentes instalar Core a mano. Guarda el error que se muestre: una vista vacía no prueba que se hayan borrado tus proyectos.

Siguiente: [prueba el proyecto de ejemplo](3-try-the-sample-project.md) o [añade tu proyecto](4-adding-your-first-project.md).
