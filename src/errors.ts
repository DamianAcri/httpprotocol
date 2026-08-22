export class HttpError extends Error {
  public readonly status: number;
  public readonly closeConnection: boolean;
  public readonly sendResponse: boolean;

  public constructor(
    status: number,
    message: string,
    closeConnection = true,
    sendResponse = true,
  ) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.closeConnection = closeConnection;
    this.sendResponse = sendResponse;
  }
}

export class IdleTimeoutError extends HttpError {
  public constructor() {
    super(408, "Keep-alive timeout", true, false);
    this.name = "IdleTimeoutError";
  }
}

export function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

