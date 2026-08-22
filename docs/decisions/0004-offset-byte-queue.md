# 0004 — Use an offset-based receive buffer

## Status

Accepted.

## Context

The first implementation copied all unread bytes back to offset zero after every
consume operation. Persistent and pipelined traffic can make that cost repeat.

## Decision

Maintain start/end offsets. Consuming data advances `start`; storage is compacted
only when an append needs capacity and the unused prefix is sufficient, otherwise
the live region is copied once into a bounded larger allocation.

## Consequences

Normal consumption is constant-time and pipelined bytes remain intact. The class
has more invariants, so exact-limit, compaction, growth and invalid-consume cases
are unit tested. Further changes require profiling evidence.

