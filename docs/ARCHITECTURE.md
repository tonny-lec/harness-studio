# Harness Studio Architecture

Harness Studio は、リポジトリ内のテキストファイルと Git を単一正本（SSOT）に据え、Antigravity (`agy`) をはじめとするコーディングエージェントのハーネスを **Inspect / Simulate / Evaluate** するローカルファーストの CLI & Web UI です。

## 製品モデル

- **Read-Only 対リポジトリ**: リポジトリ配下のハーネス設定（`AGENTS.md`, `GEMINI.md`, `.agents/` 等）は一切書き換えません。
- **3 フェーズ構成**:
  1. **Inspect** — 発見・優先順位解決・`@include` 展開・`24,000 B` 単体上限・`20,000 est. tokens` 予算・不変 `HarnessManifest` ハッシュ生成。
  2. **Simulate** — `hooks.json` 静的ドライラン（ReDoS 安全評価・`orderGuaranteed: false`）・6 イベント Protojson 出力契約検証・明示オプトインの CLI `settings.json` 権限評価（`Deny > Ask > Allow`）・MCP `tools/list` スキーマコスト試算。
  3. **Evaluate** — ブラウザ内 `transcript.jsonl` 解析・4 状態 Open Coding（`未判定` / `Pass` / `Fail` / `判定不能`）・バージョン管理されたバイナリ Rubric・Variant A/B の 2×2 ペア比較と交絡検知。

## 精度・由来ラベル契約

誤解を防ぐため、測定値と推測値・未確認層を UI と API 全体で厳密に区別します。

| ラベル       | 意味                                                                     |
| ------------ | ------------------------------------------------------------------------ |
| `実測`       | バイト長・JSON スキーマ検査・`transcript.jsonl` に記録された直接値       |
| `推定 (BPE)` | サーバー側 `gpt-tokenizer`（`o200k_base`）によるモデル独立のトークン概算 |
| `静的判定`   | `matcher` 正規表現や `permissions` ルールの静的評価結果                  |
| `部分`       | 許可ルート外ブロック、`nextCursor` 未取得、`truncated_fields` による欠損 |
| `未評価`     | 未オプトインの CLI `~/.gemini/antigravity-cli/settings.json`             |
| `実行時のみ` | シェルフックの stdout / decision やランタイム Sandbox の最終判定         |
| `手動紐付け` | ユーザーが Variant A/B に手動で紐付けた `transcript.jsonl`               |
| `原本未読込` | 再起動後にブラウザメモリ上の原本本文が未保持の状態                       |
| `小標本`     | ペア成立件数が `n < 10` の状態（勝者断定・p 値表示を行わない）           |

## セキュリティ & プライバシー境界

- **ローカルサーバー (`src/server/createServer.ts`)**: `127.0.0.1` 専用バインド、Host / Origin / `Sec-Fetch-Site` 検証、URL フラグメント経由のセッション Bearer トークン（`history.replaceState` で即消去）、CSP / `no-store` / `nosniff`、ルート別ボディ上限（16 KiB / 64 KiB / 256 KiB / 1 MiB）および `Content-Encoding` 圧縮拒否。
- **ファイルシステム封じ込め (`src/core/boundedReader.ts`)**: `realpath` に基づく許可ルート検査で symlink 脱出とディレクトリトラバーサルを遮断。
- **秘密値非露出**:
  - `mcp_config.json`: `SanitizedMcpPreview` 判別共用体により `envKeys` のみ保持し、`env` / `headers` / `url` 認証情報を排除。
  - `hooks.json`: `RawParsedHookHandler` 型（`command?: never`）によりシェル `command` 文字列を IR に非保持。
  - `permissions`: `extractPermissionsOnly` で `permissions.{deny, ask, allow}` 配列のみ抽出。
- **ReDoS 防止 (`src/adapters/agy/safeRegex.ts`)**: パターン長・入力長・量指定子上限・ネスト深さ・後方参照・先読み後読み・指数時間パターンを事前拒否。
- **Eval 永続化 (`src/server/evalStore.ts`)**:
  - `transcript.jsonl` 原本はブラウザメモリ内のみでストリーミング解析（`File.stream()`、100 MiB / 行 2 MiB 上限、逐次 SHA-256）し、サーバーへ送信・保存しません。
  - 注釈・Rubric・`HarnessManifest`（allowlist 摘要のみ）は Git 管理外の `~/.harness-studio/evals/<repoHash>/suite.json` に保存（`0700` / `0600`、symlink・別所有者拒否、一時ファイル + `sync` + `rename` のアトミック書込、楽観ロック `409`）。
  - 仮説メモ・失敗タグは既定エクスポートから除外（明示オプトインで含める）。

## アダプタ契約 (`src/core/adapter.ts`)

`HarnessAdapter` を実装することで、将来の Claude Code / Codex / Gemini CLI 対応を `src/adapters/<agent>/` に追加できます。UI とサーバーは `HarnessSnapshot` / `HarnessManifest` / `ParsedHookHandlerRecord` の共通契約のみに依存します。
