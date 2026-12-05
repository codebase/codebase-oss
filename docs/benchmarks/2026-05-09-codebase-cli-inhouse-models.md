# Bench comparison — qwen-baseline vs minimax-baseline

> Generated 2026-05-09 from `bench/results/<sweep>/runs.jsonl`.

## qwen-baseline

### Outcomes

| scenario | n | passed | failed | harness-errored |
|---|---|---|---|---|
| add-test | 1 | 1 | 0 | 0 |
| fix-typo | 1 | 1 | 0 | 0 |
| multi-file-rename | 1 | 1 | 0 | 0 |
| read-only-explain | 1 | 1 | 0 | 0 |

### Per-scenario means (passing runs only)

| scenario | n_pass | elapsed | tools | input | output | cached | $/run |
|---|---|---|---|---|---|---|---|
| add-test | 1 | 4.9s | 2.00 | 26,332 | 388 | 0 | $0.0000 |
| fix-typo | 1 | 3.4s | 2.00 | 26,000 | 187 | 0 | $0.0000 |
| multi-file-rename | 1 | 7.1s | 8.00 | 46,011 | 630 | 0 | $0.0000 |
| read-only-explain | 1 | 11.9s | 7.00 | 44,818 | 996 | 0 | $0.0000 |

### Tool usage frequency

| tool | calls |
|---|---|
| read_file | 7 |
| multi_edit | 3 |
| list_files | 3 |
| grep | 2 |
| glob | 2 |
| write_file | 1 |
| edit_file | 1 |

## minimax-baseline

### Outcomes

| scenario | n | passed | failed | harness-errored |
|---|---|---|---|---|
| add-test | 1 | 1 | 0 | 0 |
| fix-typo | 1 | 1 | 0 | 0 |
| multi-file-rename | 1 | 1 | 0 | 0 |
| read-only-explain | 1 | 1 | 0 | 0 |

### Per-scenario means (passing runs only)

| scenario | n_pass | elapsed | tools | input | output | cached | $/run |
|---|---|---|---|---|---|---|---|
| add-test | 1 | 7.1s | 2.00 | 25,074 | 427 | 0 | $0.0000 |
| fix-typo | 1 | 4.3s | 2.00 | 24,712 | 183 | 0 | $0.0000 |
| multi-file-rename | 1 | 8.5s | 8.00 | 43,872 | 645 | 0 | $0.0000 |
| read-only-explain | 1 | 7.3s | 4.00 | 33,538 | 519 | 0 | $0.0000 |

### Tool usage frequency

| tool | calls |
|---|---|
| read_file | 7 |
| multi_edit | 3 |
| grep | 2 |
| list_files | 2 |
| write_file | 1 |
| edit_file | 1 |

## A (qwen-baseline) vs B (minimax-baseline)

| scenario | A elapsed | B elapsed | Δ | A tools | B tools | Δ | A $/run | B $/run | Δ |
|---|---|---|---|---|---|---|---|---|---|
| add-test | 4.9s | 7.1s | +44% | 2.00 | 2.00 | 0% | $0.0000 | $0.0000 | — |
| fix-typo | 3.4s | 4.3s | +26% | 2.00 | 2.00 | 0% | $0.0000 | $0.0000 | — |
| multi-file-rename | 7.1s | 8.5s | +19% | 8.00 | 8.00 | 0% | $0.0000 | $0.0000 | — |
| read-only-explain | 11.9s | 7.3s | -38% | 7.00 | 4.00 | -43% | $0.0000 | $0.0000 | — |
