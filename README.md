# Harness Studio

Antigravity (`agy`) をはじめとするコーディングエージェントのハーネスを**監査・模擬・評価**するためのローカルファースト Web UI / CLI です。リポジトリのテキストファイルと Git を単一正本（SSOT）に据え、Read-Only で実効構成を可視化します。

## 現在の実装状況

- **Phase 1（実装済）— Inspect**: 実効ハーネス＆コンテキスト監査（`AGENTS.md` / `GEMINI.md` / `.agents/` / `rules.json` / `skills.json` / `plugins.json` / `hooks.json` / `mcp_config.json` / 併存 `CLAUDE.md`）。優先順位・`@include` 展開・`24,000 B` 単体上限・推定 `20,000 tokens` 予算ウォーターフォール・決定論的診断（`Critical` / `Warning` / `Trim`）・On-Demand 本文表示。
- **Phase 2（予定）— Simulate**: 権限・Hooks・MCP の静的ドライラン。
- **Phase 3（予定）— Evaluate**: スナップショット連動のエラー分析（Open Coding）・A/B 比較。

## 起動

```sh
npm ci
npm run serve
```

ビルド後に `127.0.0.1` 専用のローカルサーバーが起動し、ワンタイムトークン付き URL でブラウザが開きます（ブラウザを閉じずに止めるときは `Ctrl+C`）。

### CLI サブコマンド

```sh
# ターミナルで概要を表示
npm run inspect -- --cwd /path/to/repo

# JSON スナップショットを出力（~/.gemini/config を除外する場合は --no-global）
node dist-server/cli/index.js inspect --cwd /path/to/repo --no-global --json

# Web UI を手動で起動（自動オープン抑止）
node dist-server/cli/index.js serve --cwd /path/to/repo --port 4321 --no-open
```

`npm run dev` で Vite 単体を開いた場合は、API トークンがないため Demo Snapshot が表示されます。

## 開発・検証

```sh
npm run build
npm test
npm run format:check
```

## アーキテクチャ

- `src/core/` — 共通スナップショット型、ルート封じ込め `BoundedReader`、トークン推定器
- `src/adapters/agy/` — Antigravity (`agy`) 固有の発見・優先順位・`@include`・24KB/20k 予算・スキーマ検査
- `src/server/` — `127.0.0.1` 限定・Host/Origin 検証・Bearer Token 認証つき HTTP API
- `src/cli/` — `inspect` / `serve` エントリポイント
- `src/web/` — React + TypeScript UI（Option A v2: 3-Pane Low-Cognitive-Load Visual Workbench）
