# Bench report — qwen-baseline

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
