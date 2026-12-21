/** `string_decoder` in the demo's page. */
export class StringDecoder {
  private decoder = new TextDecoder()
  write(bytes: Uint8Array): string { return this.decoder.decode(bytes, { stream: true }) }
  end(): string { return this.decoder.decode() }
}
