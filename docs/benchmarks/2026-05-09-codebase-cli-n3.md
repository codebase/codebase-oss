# Bench comparison — qwen-n3 vs minimax-n3

> Generated 2026-05-09 from `bench/results/<sweep>/runs.jsonl`.

## qwen-n3

### Outcomes

| scenario | n | passed | failed | harness-errored |
|---|---|---|---|---|
| add-test | 3 | 3 | 0 | 0 |
| fix-typo | 3 | 3 | 0 | 0 |
| multi-file-rename | 3 | 3 | 0 | 0 |
| read-only-explain | 3 | 3 | 0 | 0 |

### Per-scenario means (passing runs only)

| scenario | n_pass | elapsed | tools | input | output | cached | $/run |
|---|---|---|---|---|---|---|---|
| add-test | 3 | 5.3s | 2.67 | 32,380 | 437 | 0 | $0.0000 |
| fix-typo | 3 | 5.7s | 4.33 | 47,762 | 445 | 0 | $0.0000 |
| multi-file-rename | 3 | 7.2s | 8.00 | 46,009 | 656 | 0 | $0.0000 |
| read-only-explain | 3 | 6.9s | 3.67 | 26,833 | 666 | 0 | $0.0000 |

### Tool usage frequency

| tool | calls |
|---|---|
| read_file | 22 |
| edit_file | 10 |
| multi_edit | 9 |
| grep | 7 |
| list_files | 4 |
| write_file | 3 |
| glob | 1 |

## minimax-n3

### Outcomes

| scenario | n | passed | failed | harness-errored |
|---|---|---|---|---|
| add-test | 3 | 3 | 0 | 0 |
| fix-typo | 3 | 3 | 0 | 0 |
| multi-file-rename | 3 | 3 | 0 | 0 |
| read-only-explain | 3 | 3 | 0 | 0 |

### Per-scenario means (passing runs only)

| scenario | n_pass | elapsed | tools | input | output | cached | $/run |
|---|---|---|---|---|---|---|---|
| add-test | 3 | 6.4s | 2.00 | 25,091 | 443 | 0 | $0.0000 |
| fix-typo | 3 | 4.5s | 2.33 | 27,543 | 206 | 0 | $0.0000 |
| multi-file-rename | 3 | 9.1s | 7.67 | 40,931 | 732 | 0 | $0.0000 |
| read-only-explain | 3 | 7.9s | 3.67 | 25,472 | 629 | 0 | $0.0000 |

### Tool usage frequency

| tool | calls |
|---|---|
| read_file | 21 |
| edit_file | 8 |
| grep | 5 |
| multi_edit | 5 |
| list_files | 4 |
| write_file | 3 |
| glob | 1 |

## A (qwen-n3) vs B (minimax-n3)

| scenario | A elapsed | B elapsed | Δ | A tools | B tools | Δ | A $/run | B $/run | Δ |
|---|---|---|---|---|---|---|---|---|---|
| add-test | 5.3s | 6.4s | +19% | 2.67 | 2.00 | -25% | $0.0000 | $0.0000 | — |
| fix-typo | 5.7s | 4.5s | -22% | 4.33 | 2.33 | -46% | $0.0000 | $0.0000 | — |
| multi-file-rename | 7.2s | 9.1s | +27% | 8.00 | 7.67 | -4% | $0.0000 | $0.0000 | — |
| read-only-explain | 6.9s | 7.9s | +14% | 3.67 | 3.67 | 0% | $0.0000 | $0.0000 | — |
