# 0002 — Separate framing from routing

## Status

Accepted.

## Context

Application handlers should not independently interpret Content-Length or
Transfer-Encoding. Multiple decision paths make request boundaries harder to
audit and can disagree.

## Decision

`framing.ts` is the only module that selects `none`, `content-length` or
`chunked`. Routing receives an already constructed body reader.

## Consequences

Framing rules have a compact test matrix and routes cannot bypass them. Supporting
a new transfer coding would require an explicit framing and body-reader change.

