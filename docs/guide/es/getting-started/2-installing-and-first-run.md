# Instala y conecta tu proveedor

Instala Specrails, comprueba sus requisitos previos e inicia sesión en el proveedor que vas a usar antes de pedirle trabajo a un agente.

## Elige la aplicación

Descarga el instalador para tu ordenador desde la [página de descargas](https://specrails.dev/download), que lista los instaladores publicados en [GitHub Releases](https://github.com/fjpulidop/specrails-desktop/releases/latest). Las versiones nativas son para macOS con Apple Silicon (`.dmg`) y Windows en x64 o ARM64 (`.exe`). La app nativa incluye el Node.js, npm y Git que necesita, así que un ordenador recién estrenado normalmente no necesita nada más de Specrails.

La distribución npm sirve Specrails en el navegador y necesita Node.js 20.19+, Git y un CLI de proveedor con sesión iniciada:

```sh
npm install -g specrails-desktop
specrails-desktop start
```

Abre `http://127.0.0.1:4200`. Esto no instala la app nativa ni activa las ventanas de misión independientes. Evita usar las dos distribuciones en el mismo puerto.

En cualquier caso, Desktop es el único software de Specrails que instalas. Specrails Core, su motor, viene con él.

## Completa la configuración

Instala al menos un proveedor compatible e inicia sesión en él con su propio CLI: Claude Code, Codex, Gemini o Kimi. También puedes conectar un [motor local](../integrations/1-ai-providers.md) en su lugar. Specrails detecta los CLI instalados; si falta una herramienta necesaria, **Más información** muestra los comandos de instalación para tu sistema operativo, y puedes comprobarlo de nuevo sin reiniciar.

No hay que crear ninguna cuenta. Specrails se abre en Misión, y un tour guiado corto te lo enseña con tarjetas pequeñas. En la primera eliges el idioma y un aspecto claro u oscuro; **Saltar** lo termina en cualquier momento.

Si tus proyectos ya están en un perfil en la nube en otro ordenador, [añade este al perfil](../cloud/1-profiles.md#second-computer).

Si vienes de Claude Code o Codex, empieza igual: un chat con tu repositorio. El Tablero, las Specs y los rails aparecen cuando resultan útiles, cada uno con una nota de una línea la primera vez que lo encuentras. Consulta el [glosario](8-glossary.md), o elige **Mostrar todo** al pie de la barra lateral para verlos todos ya.

Si la configuración indica que falta un runtime o que hay una actualización pendiente, resuélvelo en Desktop antes de construir nada. **Ajustes ▸ Actualizaciones ▸ Specrails Core** muestra la versión de Core en uso y ofrece **Completar actualización** tras una actualización interrumpida; no intentes instalar Core a mano. Guarda el error que se muestre: una vista vacía no prueba que se hayan borrado tus proyectos.

Siguiente: [prueba el proyecto de ejemplo](3-try-the-sample-project.md) o [añade tu proyecto](4-adding-your-first-project.md).
