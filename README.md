# Harness Studio

コーディングエージェントに繰り返し任せたい仕事を設計し、手元の環境に持ち出すための Web アプリです。各工程の必須入力は指示ひとつ。必要なときだけチェックや再試行を加え、実行結果から手順を見直せます。

## 起動

```sh
npm ci
npm run dev
```

表示されたローカル URL を開きます。React、TypeScript、Vite、Zustand、JSZip を使っています。設計はブラウザの localStorage に保存されます。サーバーへの同期、ブラウザ内でのエージェント実行はありません。大切な設計は JSON に書き出してください。

## 最初の 1 回

1. **設計** で「バグを直す」を開きます。再現条件や対象固有の制約を加え、チェックには実際の確認方法を書きます。単発の調査やレビューには 1 工程でも十分です。
2. **書き出し** で生成内容を確認します。いつものエージェントで試すなら Agent Skill、合否と再試行を制御するなら Codex Runner を選びます。
3. **実行結果** で Runner の `runs/<実行ID>/run-report.json` を開きます。該当工程を修正し、同じ初期条件から試した結果を並べられます。記録は一覧に戻ると破棄されます。

| 出力             | 使いどころ                                                                                                                                                                                                                                                                                          | 検証の境界                                                        |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Agent Skill      | ZIP 内の Skill フォルダを [Codex](https://developers.openai.com/codex/skills/) の `.agents/skills/`、[Claude Code](https://code.claude.com/docs/en/skills) の `.claude/skills/`、[Copilot](https://docs.github.com/en/copilot/concepts/customizations/agent-skills) の `.github/skills/` などへ配置 | SKILL.md と工程別の参照資料。停止や確認はエージェントへの指示     |
| Codex Runner     | ZIP を対象の外に展開し、認証後に `npm install`、`node run.mjs --dir /path/to/repo "タスク"`                                                                                                                                                                                                         | SDK のイベント、構造化判定、停止、試行ごとのファイルと比較用 JSON |
| Claude Code Pack | 既存の `/harness-run` と工程別コマンドを使う                                                                                                                                                                                                                                                        | 従来のコマンド集。制御は Claude への指示                          |
| workflow.json    | 保存、共有、再編集                                                                                                                                                                                                                                                                                  | v2 互換。未完成でも保存可能                                       |

パックの適用前に、生成ファイルと既存の設定を確認してください。Runner は対象のファイルを変更でき、利用料金が発生し得ます。実行完了だけで正しさやマージ可否は判断できません。

**旧版からの変更**　今回の Runner はループの上限で止まり、未解決・不合格・実行エラーでは終了コード 1 を返します。旧 ZIP は自動更新されません。既存の v2 設計は再読み込みでき、未入力や終了条件のないループを直してから実行用 ZIP を生成できます。

## 設計と検証

- [調査・設計判断・次に試す実験](docs/RESEARCH.md)
- [データ形式と実行の契約](docs/PRODUCT_MODEL.md)
- [どこまで手順を決めるか](docs/AGENTIC_WORKFLOW_BASICS.md)
- [書き出しと検証コマンドの使い方](docs/HARNESS_DESIGN_GUIDE.md)
- [比較して改善する](docs/SELF_IMPROVEMENT_LOOP_GUIDE.md)
- [テスト戦略と手動確認](TESTING.md)

```sh
npm run build && npm test && npm run format:check
```

開発時は `npm run test:watch` で変更を監視し、`npm run format` で整形できます。
