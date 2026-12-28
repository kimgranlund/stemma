// Types for the vendored woff2-encoder: the two functions Stemma calls, so type checking never reads the minified file.
export function compress(font: Uint8Array): Promise<Uint8Array<ArrayBuffer>>;
export function decompress(woff2: Uint8Array): Promise<Uint8Array<ArrayBuffer>>;
