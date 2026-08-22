export type HttpVersion = "HTTP/1.0" | "HTTP/1.1";

export interface HeaderField {
  readonly name: Buffer;
  readonly value: Buffer;
  readonly normalizedName: string;
}

export interface ParsedRequestHead {
  readonly method: string;
  readonly target: Buffer;
  readonly version: HttpVersion;
  readonly fields: readonly HeaderField[];
}

export type RequestFraming =
  | { readonly kind: "none" }
  | { readonly kind: "content-length"; readonly length: number }
  | { readonly kind: "chunked" };

export interface BodyReader {
  /** Decoded body length when known before reading, otherwise null. */
  readonly length: number | null;
  read(): Promise<Buffer>;
  discard(): Promise<void>;
  trailers(): readonly HeaderField[];
}

export interface HttpResponse {
  readonly status: number;
  readonly headers?: readonly (readonly [string, string])[];
  readonly body: BodyReader;
}

export interface ServerLimits {
  readonly maxHeaderBytes: number;
  readonly maxBodyBytes: number;
  readonly maxChunkExtensionBytes: number;
  readonly maxTrailerBytes: number;
  readonly maxBufferedBytes: number;
  readonly headersTimeoutMs: number;
  readonly requestTimeoutMs: number;
  readonly keepAliveTimeoutMs: number;
}

export interface ServerOptions {
  readonly limits?: Partial<ServerLimits>;
  readonly onError?: (error: unknown) => void;
}
