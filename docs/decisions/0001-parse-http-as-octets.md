# 0001 — Parse HTTP syntax as octets

## Status

Accepted.

## Context

TCP delivers an ordered byte stream. Decoding an entire request as Unicode before
finding the request-line and field boundaries can produce implementation-specific
interpretations of malformed octets.

## Decision

Locate CRLF boundaries and validate request-line/field grammar on `Buffer`
instances. Decode only individual validated components as ASCII or Latin-1.

## Consequences

Parser code is more explicit, but wire boundaries cannot be changed by Unicode
normalisation. This follows [RFC 9112 Section 2.2](https://www.rfc-editor.org/rfc/rfc9112#section-2.2).

