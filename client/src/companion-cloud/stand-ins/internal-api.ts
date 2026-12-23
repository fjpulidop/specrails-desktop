/** The app's own API, which the tools ask for everything: here nothing goes through the network. */
import { theDesk } from '../desk/desk'

export const internalHeaders = (): Record<string, string> => ({})
export const createInternalApi = ({ port }: { port: number }) => ({ call: (method: string, path: string) => theDesk().api(port, method, path) })
