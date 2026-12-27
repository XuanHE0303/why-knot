import {randomBytes} from 'node:crypto'

export const random = () => randomBytes(32).toString('base64url')
export class Problem extends Error {
  constructor(message, status = 400) { super(message); this.status = status }
}
