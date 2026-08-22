# Correctness and security policy

HTTP request boundaries are security-sensitive whenever more than one recipient
handles a connection, such as a reverse proxy in front of an origin server. This
implementation therefore prefers strict, terminal failure over ambiguous
normalisation.

## Framing policy

| Input | Behaviour |
|---|---|
| One valid `Content-Length` | Stream exactly that many octets |
| Repeated/comma-separated identical lengths | Normalise to one length |
| Conflicting, invalid or overflowing lengths | 400 and close |
| Body over configured limit | 413 and close |
| `Transfer-Encoding: chunked` | Incremental bounded decoder |
| Transfer-Encoding plus any Content-Length | 400 and close |
| Unknown coding before final chunked | 501 and close |
| Final coding other than chunked | 400 and close |
| Transfer-Encoding on HTTP/1.0 | 400 and close |
| Incomplete fixed or chunked body | Close; never reuse |

The policy follows [RFC 9112 Sections 6.1 and 6.3](https://www.rfc-editor.org/rfc/rfc9112#section-6.3)
and its request-smuggling discussion in Section 11.2.

## Parser policy

- Message boundaries are located as bytes before field content is decoded.
- The normal `METHOD SP TARGET SP VERSION` request-line form is required.
- Whitespace before a field colon, malformed names, control bytes and obsolete
  line folding are rejected.
- HTTP/1.1 requires exactly one non-empty `Host` field.
- Repeated fields are retained until framing has been resolved.

## Resource policy

All limits are configurable. Defaults are 8 KiB for a request head, 1 MiB for a
decoded body, 1 KiB aggregate chunk-extension data, 8 KiB of trailers and 2 MiB
of buffered TCP data. Header, whole-request and idle keep-alive deadlines are
10 s, 30 s and 5 s respectively.

Response producers stop after `socket.write()` returns `false` and resume only
after `drain`. A close or error before `drain` rejects the write.

## Scope

This is an educational origin server, not a hardened proxy or production HTTP
stack. Report security issues privately to `damianacridev@gmail.com`.

