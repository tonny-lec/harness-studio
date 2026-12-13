# 検証手順

リポジトリのルートでロック済み依存を `npm ci` で用意します。認証情報や実モデルは不要です。

```sh
npm test -- src/export/runner.test.ts
npm run build && npm test && npm run format:check
git diff --check
```

ビルドには TypeScript の型検査を含みます。生成用の .mjs は Vite が文字列として読み込むため、型検査とは別に構文と実行の両方をテストします。

## 契約ごとの確認

| 対象                                                                                                                  | 観測するもの                                                                                                                                                                                                              |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [生成されたランナー](src/export/runner.test.ts)                                                                       | 実際のパックを一時ディレクトリへ書き出し、SDK 境界だけを模擬して Node.js の別プロセスで実行。ターン数、終了コード、完了イベント、コマンド照合、再試行、試行別の成果物、失敗時の停止、記録の再読込、改善ツールの動作を確認 |
| [Codex Runner](src/export/exportCodexRunnerPack.test.ts)                                                              | ファイル一覧、マニフェスト、プロンプト、両スクリプトの node --check                                                                                                                                                       |
| [Agent Skill](src/export/exportAgentSkill.test.ts)                                                                    | 名前の制約、説明の引用、参照の解決、条件と確認項目の引き継ぎ                                                                                                                                                              |
| [ZIP の往復](src/export/zipBundle.test.ts)                                                                            | 全テンプレートと 3 種類のパックの組み合わせで圧縮・展開し、CRC、ファイル数、内容、設計の再読込を確認                                                                                                                      |
| [Claude Code Pack](src/export/exportClaudeCodePack.test.ts)                                                           | コマンド名、引数、成果物、ループの終了、判定形式                                                                                                                                                                          |
| [設計 JSON](src/export/workflowJson.test.ts)、[検証](src/utils/validateWorkflow.test.ts)                              | v2 の往復、任意のコマンド、空欄、重複 ID、試行上限、出口のないループ                                                                                                                                                      |
| [実行計画](src/export/plan.test.ts)、[指示](src/export/stepPrompt.test.ts)、[ストア](src/store/workflowStore.test.ts) | 工程順、既定値、項目の編集と複製の独立性                                                                                                                                                                                  |

テストは Vitest の Node 環境で動きます。ストア用の localStorage は [setup.ts](src/test/setup.ts) で代替します。失敗例と、同じ境界を通過できる正常例を残してください。UI、実 SDK のバージョン差、モデルが指示に従うか、実際の課金や実行時間は自動テストの対象外です。

## 画面と ZIP の確認

1. `npm run dev` で「バグを直す」を作り、チェックに `npm test && echo done` を入力。書き出しで ZIP が無効、JSON は有効であることを確認。エラーから同じ工程に戻り、`npm test` に変更。
2. Skill の ZIP を展開して、SKILL.md 内のリンクと照合。Codex Runner の ZIP の manifest.json とチェック用の指示に `npm test` が入ることを確認。幅 390px でも設定欄とファイル一覧にアクセスできることを確認。
3. 同じパックの成功と失敗の run-report.json を「実行結果」に並べる。不合格と再試行の件数を照合し、工程名を押すと編集できることを確認。
4. 指示を変更後に同じ記録を開く。工程番号のみになり、古い結果から別の工程を編集できないことを確認。一覧に戻って開き直すと設計だけが残る。
5. 実モデル評価は[調査メモの比較手順](docs/RESEARCH.md)に従い、テスト用のコピーと予算を別途用意する。SDK の模擬結果を品質評価に使わない。
