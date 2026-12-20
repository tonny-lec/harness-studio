# Harness Studio

Antigravity (`agy`) をはじめとするコーディングエージェントのハーネスを **監査・模擬・評価** するためのローカルファースト CLI / Web UI です。リポジトリのテキストファイルと Git を単一正本（SSOT）に据え、リポジトリ設定は一切変更しません（Read-Only）。

## 機能概要（Phase 1–3）

- **Inspect（Phase 1）**: 実効ハーネス監査（`AGENTS.md` / `GEMINI.md` / `.agents/` / `rules.json` / `skills.json` / `plugins.json` / `hooks.json` / `mcp_config.json` / 併存 `CLAUDE.md`）。優先順位レーン、`@include` 展開、`24,000 B` 単体上限、推定 `20,000 tokens`（`o200k_base` BPE）予算ブロックバー、決定論的診断、不変 `HarnessManifest` ハッシュ、On-Demand 本文表示。
- **Simulate（Phase 2）**:
  - **Hooks Dry-Run**: 6 ライフサイクルイベントに対する `matcher` 静的評価（ReDoS 安全・`orderGuaranteed: false`）、6 イベント Protojson 出力契約バリデータ、明示オプトインでの CLI `~/.gemini/antigravity-cli/settings.json` 権限評価（`Deny > Ask > Allow`）。
  - **MCP Schema Cost**: 既定 Lazy Loading 前提で、`tools/list` JSON の Index / Full Schema / What-if 除外差分をサーバー側 BPE で試算（ライブ接続なし）。
- **Evaluate（Phase 3）**:
  - **Open Coding & Rubrics**: ブラウザ内ストリーミング `transcript.jsonl` 解析（原本はメモリ内のみ保持）、4 状態判定（`未判定` / `Pass` / `Fail` / `判定不能`）、行アンカー固定、キーボード操作（`j`/`k`/`1`/`2`/`3`/`0`/`z`）、失敗タグの Pareto 表示とバイナリ Rubric 昇格。
  - **Harness A/B Comparison**: Variant A/B の不変 `HarnessManifest` 構造差分、`2×2` ペア結果マトリクス、Eligibility Funnel、交絡因子レーダー（`モデル不一致` / `部分ログ` / `Rubric 版不一致` / `スコープ不一致`）、`小標本 (n < 10)` ガード。

## 起動

```sh
npm ci
npm run serve
```

ビルド後に `127.0.0.1` 専用のローカルサーバーが起動し、ワンタイムトークン付き URL でブラウザが開きます（終了は `Ctrl+C`）。

### CLI サブコマンド

```sh
# Inspect: ターミナル概要 / JSON 出力
npm run inspect -- --cwd /path/to/repo
node dist-server/cli/index.js inspect --cwd /path/to/repo --no-global --json

# Simulate: Hooks 静的ドライラン（CLI permissions は --include-cli-permissions で明示読取）
node dist-server/cli/index.js simulate --event PreToolUse --tool run_command --cwd /path/to/repo --json
node dist-server/cli/index.js simulate --event PreToolUse --tool run_command --arg "rm -rf dist" --include-cli-permissions

# Serve: 手動ポート指定・ブラウザ自動起動抑止
node dist-server/cli/index.js serve --cwd /path/to/repo --port 4321 --no-open
```

`npm run dev` で Vite 単体を開いた場合は、API トークンがないため Demo Snapshot が表示されます。

## 開発・検証

```sh
npm run build
npm test
npm run format:check
```

詳細は [TESTING.md](TESTING.md) を参照してください。

## アーキテクチャ & ドキュメント

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — 精度ラベル契約、セキュリティ/プライバシー境界、アダプタ設計
- [TESTING.md](TESTING.md) — 自動テスト契約一覧と手動ブラウザ確認チェックリスト
- [docs/RESEARCH.md](docs/RESEARCH.md) — 事前調査記録（v0.1 期メモ）

```text
src/core/          共通型・BoundedReader・BPE トークン推定・Streaming SHA-256・A/B 比較
src/adapters/agy/  Antigravity 発見・検証・safeRegex・permissions・Hooks/MCP シミュレータ
src/server/        127.0.0.1 限定 HTTP API・所有者限定 EvalStore (~/.harness-studio/evals/)
src/cli/           inspect / simulate / serve エントリポイント
src/web/           React + TypeScript UI・ブラウザ内 transcript.jsonl ストリーミング解析
```
