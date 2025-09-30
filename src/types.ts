import * as net from "net";

export type TCPConn = {
    socket: net.Socket;
    err: Error|null;
    ended: boolean;

    reader :null|{
        resolve: (value: Buffer | PromiseLike<Buffer>) => void;
        reject: (reason: Error) => void;
    };

};

export type DynBuf = { 
    data: Buffer;
    length: number;
};

// a parsed HTTP request header
export type HTTPReq = {
    method: string,
    uri: Buffer,
    version: string,
    headers: Buffer[],
};

// an HTTP response
export type HTTPRes = {
    code: number,
    headers: Buffer[],
    body: BodyReader,
};

export type BodyReader = {
    // the "Content-Length", -1 if unknown.
    length: number,
    // read data. returns an empty buffer after EOF.
    read: () => Promise<Buffer>,
};
