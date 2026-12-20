# 検証手順

リポジトリルートで `npm ci` を実行後、認証情報や実モデルなしで以下を検証できます。

```sh
npm run format:check
npm run build
npx vitest run
```

> [!NOTE]
> `src/server/server.test.ts` は `127.0.0.1` のループバック TCP を待受けるため、ネットワーク遮断サンドボックス内では `EPERM` になります。通常のローカル環境で実行してください。

## テスト契約一覧（全 12 スイート）

| テストファイル                                                    | 検証対象                                                                                       |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| [boundedReader.test.ts](src/core/boundedReader.test.ts)           | 許可ルート封じ込め、symlink 脱出拒否、macOS `/var` ↔ `/private/var` 正規化                     |
| [tokens.test.ts](src/core/tokens.test.ts)                         | `o200k_base` BPE 推定、日本語混在ケース、UTF-8 行境界切り詰め                                  |
| [streamingSha256.test.ts](src/core/streamingSha256.test.ts)       | `node:crypto` SHA-256 との一致（境界長・UTF-8・任意チャンク分割）                              |
| [evalComparison.test.ts](src/core/evalComparison.test.ts)         | マニフェスト差分、2×2 行列、Eligibility Funnel、交絡検知、Pareto、既定エクスポートのメモ除外   |
| [inspectAgy.test.ts](src/adapters/agy/inspectAgy.test.ts)         | 階層探索、`@include` 24KB 制限・循環検知、Plugin 配置誤り、MCP 秘密値非露出、20k 予算降格      |
| [safeRegex.test.ts](src/adapters/agy/safeRegex.test.ts)           | ワイルドカード・完全一致・部分一致あいまい警告・構文エラー・ReDoS 敵対パターン拒否             |
| [simulateHooks.test.ts](src/adapters/agy/simulateHooks.test.ts)   | 個別 `enabled`、配置誤り、`command` 非保持、既定 30s、6 イベント Protojson 契約検証            |
| [permissions.test.ts](src/adapters/agy/permissions.test.ts)       | オプトイン未読取、`Deny > Ask > Allow`、`regex:`/`glob`、非 `permissions` 値非露出             |
| [simulateMcpTax.test.ts](src/adapters/agy/simulateMcpTax.test.ts) | BPE 合計と除外差分、`nextCursor` 部分扱い、深さ/ツール数上限、原本非エコー                     |
| [transcriptParser.test.ts](src/web/transcriptParser.test.ts)      | 実 `transcript.jsonl` 形式、CRLF、不正行、2 MiB 超行スキップ、原本本文の `telemetry` 非混入    |
| [evalStore.test.ts](src/server/evalStore.test.ts)                 | `0700`/`0600` 権限、symlink 拒否、アトミック書込、CAS `409`、冪等インポート、生フィールド排除  |
| [server.test.ts](src/server/server.test.ts)                       | `401`/`403`/`409`/`413`/`415`、`Sec-Fetch-Site`、Simulate / Evaluate 全 API の統合セキュリティ |

## 手動ブラウザ E2E チェックリスト

1. `npm run serve` を起動し、URL フラグメント（`#token=...`）がアドレスバーから消えることを確認。
2. **Inspect**: `CWD` 切替、`Global (~/.gemini/config)` トグル、折りたたまれた `Skills` グループの開閉、`On-Demand` 本文表示、`Rescan` を確認。
3. **Simulate**:
   - `Hooks Dry-Run` でイベント・ツール名切替、`CLI settings.json を読み込む` のトグル、Protojson `不正サンプル` / `有効サンプル` 検証を確認。
   - `MCP Schema Cost` で `tools/list` JSON のファイル選択・貼付、チェック解除による What-if 差分再計算、`Raw Schema Preview` の既定折りたたみを確認。
4. **Evaluate**:
   - `Open Coding & Rubrics` で `transcript.jsonl` を読み込み、`j`/`k`/`1`/`2`/`3`/`z` ショートカット、行アンカー固定、失敗タグの Rubric 昇格、メモ除外既定エクスポートを確認。
   - サーバー再起動後に `原本未読込` 表示へ切り替わり、同一 SHA-256 の再インポートで本文抜粋が復帰することを確認。
   - `Harness A/B Comparison` で Variant A/B の固定、2×2 マトリクス、交絡因子、`横並びトレース比較` モーダルを確認。
