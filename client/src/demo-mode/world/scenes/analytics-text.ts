/** The words of the Analytics scene in each language: what the spending was about. */
import { translated } from './text'

export interface AnalyticsSceneText {
  app: { specs: string[]; missions: string[] }
  shop: { specs: string[]; missions: string[] }
  help: { specs: string[]; missions: string[] }
  anything: string
}

const en: AnalyticsSceneText = {
  app: { specs: ['Export customers to CSV', 'Filter orders by date', 'Invoices in PDF', 'Email with the order status', 'Choose which notices to receive', 'Sign in with a passkey'], missions: ['Order notices', 'What support needs every week', 'Faster search on the orders page', 'Prepare the summer campaign'] },
  shop: { specs: ['Follow a delivery on a map', 'Pay in installments', 'Save the cart between visits'], missions: ['Follow deliveries on a map', 'Fewer abandoned carts'] },
  help: { specs: ['First steps, in five minutes', 'Search in the documentation'], missions: ['A guide for new customers'] },
  anything: 'This is a demo, so my answers are written in advance. The rest is real: change the period, filter by what the spending was for, or click a model.',
}
const es: AnalyticsSceneText = {
  app: { specs: ['Exportar clientes a CSV', 'Filtrar pedidos por fecha', 'Facturas en PDF', 'Correo con el estado del pedido', 'Elegir qué avisos recibir', 'Entrar con una llave de acceso'], missions: ['Avisos de pedidos', 'Qué necesita soporte cada semana', 'Búsqueda más rápida en la página de pedidos', 'Preparar la campaña de verano'] },
  shop: { specs: ['Seguir una entrega en un mapa', 'Pagar a plazos', 'Guardar el carrito entre visitas'], missions: ['Seguir las entregas en un mapa', 'Menos carritos abandonados'] },
  help: { specs: ['Primeros pasos, en cinco minutos', 'Buscar en la documentación'], missions: ['Una guía para clientes nuevos'] },
  anything: 'Esto es una demo, así que mis respuestas están escritas de antemano. Lo demás es real: cambia el periodo, filtra por para qué fue el gasto o pulsa en un modelo.',
}

/** The other languages of the app are in `text/`. */
const TEXT: Record<string, AnalyticsSceneText> = { en, es, ...translated('analytics') }
export const analyticsSceneText = (language: string): AnalyticsSceneText => TEXT[language] ?? en
