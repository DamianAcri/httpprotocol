import * as net from "net";
import { TCPConn, DynBuf, HTTPReq, HTTPRes, BodyReader } from './types';
import { HTTPError } from './HTTPError';

// HTTP header size limit
const kMaxHeaderLen = 1024 * 8;
// Maximum buffer size to prevent memory exhaustion
const kMaxBufferSize = 1024 * 1024; // 1MB limit

const server = net.createServer( {
    pauseOnConnect: true, // req by TCPConn
});

function bufPush(buf: DynBuf, data: Buffer): void {
    const newLen = buf.length + data.length;
    
    // prevent memory exhaustion attacks
    if (newLen > kMaxBufferSize) {
        throw new HTTPError(413, 'request too large');
    }
    
    if (newLen > buf.data.length) {
        let cap = Math.max(buf.data.length, 32);

        while (cap < newLen) {
            cap *= 2; // double until big enough
        }
        
        // additional safety check
        if (cap > kMaxBufferSize) {
            cap = kMaxBufferSize;
        }

        const grown = Buffer.alloc(cap);
        buf.data.copy(grown, 0, 0);
        buf.data = grown;
        
    }
    data.copy(buf.data, buf.length, 0);
    buf.length = newLen;
}

function bufPop(buf: DynBuf, len: number): void {
    buf.data.copy(buf.data, 0, len);
    buf.length -= len;
}

function cutMessage(buf: DynBuf): null|HTTPReq {
    // HTTP headers end with double CRLF
    const idx = buf.data.subarray(0, buf.length).indexOf('\r\n\r\n');
    if (idx < 0) {
        if (buf.length >= kMaxHeaderLen) {
            throw new HTTPError(413, 'header is too large');
        }
        return null;    // header incomplete
    }
    // extract and parse the complete header
    const msg = parseHTTPReq(buf.data.subarray(0, idx + 4));
    bufPop(buf, idx + 4);
    return msg;
}

// parse HTTP request header
function parseHTTPReq(data: Buffer): HTTPReq {
    // break data into individual lines
    const lines: Buffer[] = splitLines(data);
    if (lines.length === 0) {
        throw new HTTPError(400, 'empty request');
    }
    // first line contains method, URI, and version
    const firstLine = lines[0];
    if (!firstLine) {
        throw new HTTPError(400, 'missing request line');
    }
    const [method, uri, version] = parseRequestLine(firstLine);
    // remaining lines are header fields
    const headers: Buffer[] = [];
    for (let i = 1; i < lines.length - 1; i++) {
        const line = lines[i];
        if (line) {
            const h = Buffer.from(line);    // make copy
            if (!validateHeader(h)) {
                throw new HTTPError(400, 'bad field');
            }
            headers.push(h);
        }
    }
    // last line should be empty (end of headers)
    const lastLine = lines[lines.length - 1];
    console.assert(lastLine && lastLine.length === 0);
    return {
        method: method, uri: uri, version: version, headers: headers,
    };
}

function splitLines(data: Buffer): Buffer[] {
    const lines: Buffer[] = [];
    let start = 0;
    for (let i = 0; i < data.length - 1; i++) {
        if (data[i] === 0x0d && data[i + 1] === 0x0a) { // \r\n
            lines.push(data.subarray(start, i));
            start = i + 2;
            i++; // skip \n
        }
    }
    if (start < data.length) {
        lines.push(data.subarray(start));
    }
    return lines;
}

function parseRequestLine(line: Buffer): [string, Buffer, string] {
    const parts = line.toString().split(' ');
    if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
        throw new HTTPError(400, 'bad request line');
    }
    return [parts[0], Buffer.from(parts[1]), parts[2]];
}

function validateHeader(header: Buffer): boolean {
    // basic validation: must contain ':'
    return header.indexOf(':') > 0;
}

// creates a body reader for http requests with content-length
function readerFromConnLength(
    conn: TCPConn, buf: DynBuf, remain: number): BodyReader
{
    return {
        length: remain,
        read: async (): Promise<Buffer> => {
            if (remain === 0) {
                return Buffer.from(''); // all data consumed
            }
            if (buf.length === 0) {
                // buffer empty, need to read more from socket
                const data = await soRead(conn);
                bufPush(buf, data);
                if (data.length === 0) {
                    // connection closed but still expecting data
                    throw new Error('Unexpected EOF from HTTP body');
                }
            }
            // take as much as we can from buffer
            const consume = Math.min(buf.length, remain);
            remain -= consume;
            const data = Buffer.from(buf.data.subarray(0, consume));
            bufPop(buf, consume);
            return data;
        }
    };
}

function soRead(conn: TCPConn): Promise<Buffer> {
    console.assert(!conn.reader); // only one read at a time
    return new Promise((resolve, reject) => {
        if (conn.err) {
            reject(conn.err);
            return;
        }

        if (conn.ended) {
            resolve(Buffer.from('')); // EOF
            return;
        }

        conn.reader = {resolve: resolve, reject: reject}; //save the promise's resolve/reject to be called later
        conn.socket.resume(); // resume reading until 'data' event
    });
}

// data event fulfills the promise
function soWrite(conn: TCPConn, data: Buffer): Promise<void> {
    console.assert(data.length > 0); // no reads while writing
    return new Promise((resolve, reject) => {
        if (conn.err) {
            reject(conn.err);
            return;
        }

        conn.socket.write(data, (err?: Error | null) => {
            if (err) {
                reject(err);
            } else {
                resolve();
            
            }
        });
    });
};

function soInit(socket: net.Socket): TCPConn {
    const conn: TCPConn = {
        socket: socket,
        reader: null,
        err: null,
        ended: false,
    };

    socket.on('data', (data:Buffer) => {
        console.assert(conn.reader);
        conn.socket.pause(); // pause reading until next soRead
        conn.reader!.resolve(data); // if reader is not null, resolve it
        conn.reader = null;
    });

    socket.on('end', () => {
        conn.ended = true;
        if (conn.reader) {
            conn.reader.resolve(Buffer.from('')); // EOF
            conn.reader = null;
        }
    });

    socket.on('error', (err: Error) => {
        conn.err = err;
        if (conn.reader) {
            conn.reader.reject(err);
            conn.reader = null;
        }
    });

    return conn;
}

// connection handler with async/await
async function newConn(socket: net.Socket): Promise<void> {
    console.log('new connection', socket.remoteAddress, socket.remotePort);
    const conn: TCPConn = soInit(socket);
    try {
        await serveClient(conn);
    } catch (exc) {
        console.error('exception:', exc);
        
        // send error response for HTTP errors
        if (exc instanceof HTTPError) {
            try {
                const errorResp: HTTPRes = {
                    code: exc.code,
                    headers: [Buffer.from('Server: my_first_http_server')],
                    body: readerFromMemory(Buffer.from(exc.message + '\n')),
                };
                await writeHTTPResp(conn, errorResp);
            } catch (writeErr) {
                console.error('failed to send error response:', writeErr);
            }
        }
    } finally {
        socket.destroy();
    }
}

// get header value by key name
function fieldGet(headers: Buffer[], key: string): null|Buffer {
    const target = key.toLowerCase() + ':';
    for (const header of headers) {
        const headerStr = header.toString().toLowerCase();
        if (headerStr.startsWith(target)) {
            // extract value after colon and trim whitespace
            const value = header.toString().substring(key.length + 1).trim();
            return Buffer.from(value);
        }
    }
    return null;
}

// creates a body reader from static data in memory
function readerFromMemory(data: Buffer): BodyReader {
    let done = false;
    return {
        length: data.length,
        read: async (): Promise<Buffer> => {
            if (done) {
                return Buffer.from(''); // no more data
            } else {
                done = true;
                return data;
            }
        },
    };
}

// creates body reader from http request
function readerFromReq(conn: TCPConn, buf: DynBuf, req: HTTPReq): BodyReader {
    let bodyLen = -1;
    const contentLength = fieldGet(req.headers, 'Content-Length');
    if (contentLength) {
        bodyLen = parseInt(contentLength.toString());
        if (isNaN(bodyLen) || bodyLen < 0) {
            throw new HTTPError(400, 'bad Content-Length');
        }
        // prevent excessive body sizes
        if (bodyLen > kMaxBufferSize) {
            throw new HTTPError(413, 'body too large');
        }
    }
    
    if (bodyLen >= 0) {
        return readerFromConnLength(conn, buf, bodyLen);
    } else {
        // no body or unknown length
        return readerFromMemory(Buffer.from(''));
    }
}

// encode http response headers
function encodeHTTPResp(resp: HTTPRes): Buffer {
    const statusLine = `HTTP/1.1 ${resp.code} ${getStatusText(resp.code)}\r\n`;
    let headerStr = statusLine;
    
    for (const header of resp.headers) {
        headerStr += header.toString() + '\r\n';
    }
    headerStr += '\r\n'; // end headers
    
    return Buffer.from(headerStr);
}

// get status text for http codes
function getStatusText(code: number): string {
    switch (code) {
        case 200: return 'OK';
        case 400: return 'Bad Request';
        case 404: return 'Not Found';
        case 413: return 'Payload Too Large';
        case 500: return 'Internal Server Error';
        default: return 'Unknown';
    }
}

// send an HTTP response through the socket
async function writeHTTPResp(conn: TCPConn, resp: HTTPRes): Promise<void> {
    if (resp.body.length < 0) {
        throw new Error('TODO: chunked encoding');
    }
    // set the "Content-Length" field
    console.assert(!fieldGet(resp.headers, 'Content-Length'));
    resp.headers.push(Buffer.from(`Content-Length: ${resp.body.length}`));
    // write the header
    await soWrite(conn, encodeHTTPResp(resp));
    // write the body
    while (true) {
        const data = await resp.body.read();
        if (data.length === 0) {
            break;
        }
        await soWrite(conn, data);
    }
}

// handles http requests and generates responses
async function handleReq(req: HTTPReq, body: BodyReader): Promise<HTTPRes> {
    try {
        // route based on request uri
        let resp: BodyReader;
        const uri = req.uri.toString('latin1');
        
        switch (uri) {
        case '/echo':
            // echo back the request body
            resp = body;
            break;
        case '/':
            resp = readerFromMemory(Buffer.from('hello world.\n'));
            break;
        default:
            // return 404 for unknown routes
            return {
                code: 404,
                headers: [Buffer.from('Server: my_first_http_server')],
                body: readerFromMemory(Buffer.from('not found\n')),
            };
        }

        return {
            code: 200,
            headers: [Buffer.from('Server: my_first_http_server')],
            body: resp,
        };
    } catch (err) {
        console.error('error in handleReq:', err);
        // return 500 for internal errors
        return {
            code: 500,
            headers: [Buffer.from('Server: my_first_http_server')],
            body: readerFromMemory(Buffer.from('internal server error\n')),
        };
    }
}

async function serveClient(conn: TCPConn): Promise<void> {
    const buf: DynBuf = {data: Buffer.alloc(0), length: 0};
    while (true) {
        try {
            // try to get 1 request header from the buffer
            const msg: null|HTTPReq = cutMessage(buf);
            if (!msg) {
                // need more data to complete request
                const data: Buffer = await soRead(conn);
                bufPush(buf, data);
                if (data.length === 0) {
                    console.log('end connection');
                    return;
                }
                continue;
            }

            // process the message and send the response
            const reqBody: BodyReader = readerFromReq(conn, buf, msg);
            const res: HTTPRes = await handleReq(msg, reqBody);
            await writeHTTPResp(conn, res);
            
            // close the connection for HTTP/1.0
            if (msg.version === 'HTTP/1.0') {
                return;
            }
            
            // make sure that the request body is consumed completely
            while ((await reqBody.read()).length > 0) { /* empty */ }
            
        } catch (err) {
            // let the error bubble up to newConn for proper handling
            throw err;
        }
    } // loop for requests
}

// Connect the server to use the new connection handler
server.on('connection', newConn);
server.listen({
    host: "127.0.0.1",
    port: 8080
});

console.log('Server listening on 127.0.0.1:8080');

