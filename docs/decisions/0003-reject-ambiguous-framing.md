# 0003 — Reject ambiguous message framing

## Status

Accepted.

## Context

Different interpretations of Transfer-Encoding and Content-Length can
desynchronise an intermediary and origin server.

## Decision

Reject TE+CL with 400 and close. Accept repeated Content-Length only when every
decimal value is identical. Reject conflicts, invalid syntax, overflow,
incomplete bodies and malformed chunks without connection reuse.

## Consequences

The server is intentionally stricter than implementations that normalise TE+CL
toward Transfer-Encoding. The boundary policy is simple to audit and follows the
strict path described by [RFC 9112 Sections 6.3 and 11.2](https://www.rfc-editor.org/rfc/rfc9112#section-6.3).

