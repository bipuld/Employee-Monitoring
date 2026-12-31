/** The open WebSocket, for small signs: typing, received, read. */
let socket: WebSocket | null = null
export const setSocket = (ws: WebSocket | null) => {
  socket = ws
}
export function signal(message: object) {
  if (socket?.readyState !== WebSocket.OPEN) return false
  socket.send(JSON.stringify(message))
  return true
}

/** Lets code outside React change the page. */
let go: (to: string) => void = () => undefined
export const setGo = (f: typeof go) => {
  go = f
}
export const goTo = (to: string) => go(to)
