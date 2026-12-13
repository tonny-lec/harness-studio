import type { Step, StepKind, Workflow, WorkflowBlock } from "../types/workflow";
import { createId } from "../utils/id";

export type WorkflowTemplate = {
  id: string;
  name: string;
  tagline: string;
  /** What you get and when to use it, in plain language. */
  description: string;
  build: () => Workflow;
};

const step = (kind: StepKind, name: string, instruction: string, expectedOutput = ""): Step => ({
  id: createId(),
  kind,
  name,
  instruction,
  expectedOutput,
  checklist: [],
});

const stepBlock = (s: Step): WorkflowBlock => ({ id: createId(), type: "step", step: s });

const loopBlock = (
  name: string,
  steps: Step[],
  maxIterations: number,
  exitCondition: string,
): WorkflowBlock => ({
  id: createId(),
  type: "loop",
  name,
  steps,
  maxIterations,
  exitCondition,
});

export const workflowTemplates: WorkflowTemplate[] = [
  {
    id: "bugfix",
    name: "バグを直す",
    tagline: "修正 → チェック",
    description: "小さな不具合を再現し、修正前後の挙動と既存機能を確かめます。",
    build: () => ({
      id: createId(),
      name: "バグを直す",
      description:
        "再現手順または期待する挙動がある不具合を修正するときに使う。調査だけの依頼は対象外。",
      context: "対象の規約と既存の検証方法を確認する。依頼範囲を守り、他の変更を残す。",
      blocks: [
        loopBlock(
          "修正と再検証",
          [
            step(
              "generate",
              "再現して修正する",
              "失敗例と正常な対照例を確認し、原因を絞って修正してください。再発を検出するテストを残し、変更後も両方を確認してください。",
              "原因、変更箇所、修正前後の結果、未確認の点",
            ),
            step(
              "gate",
              "修正を確かめる",
              "最新の差分とテストを確認してください。変更前に失敗した例が通り、正常例が壊れていないことを確かめ、実際の結果を根拠に判定してください。",
            ),
          ],
          2,
          "不具合を再現するテストと正常例が通り、テストの無効化や無関係な変更がない",
        ),
      ],
    }),
  },
  {
    id: "coding",
    name: "複数箇所のコード変更",
    tagline: "調査 → 計画 → 実装・検証 → レビュー",
    description: "影響範囲が広い変更を計画し、検証後に差分と残ったリスクをレビューします。",
    build: () => ({
      id: createId(),
      name: "コード変更ワークフロー",
      description:
        "複数箇所にまたがる変更の影響調査・実装・検証・レビューを一貫して行うときに使う。",
      context:
        "対象リポジトリの規約に従うこと。変更はタスクに必要な範囲に留め、無関係なリファクタリングをしない。",
      blocks: [
        stepBlock(
          step(
            "research",
            "関連コードを調査する",
            "タスクに関係するファイル・既存の実装パターン・テスト・制約を調べて、確認できた事実と不明点を整理してください。コードはまだ変更しないでください。",
            "関連ファイル一覧、確認できた事実、不明点、変更方針の候補",
          ),
        ),
        stepBlock(
          step(
            "plan",
            "実装計画を立てる",
            "調査結果に基づいて、変更するファイル・変更内容・検証方法・完了条件をまとめてください。",
            "変更計画(対象ファイル、変更内容、検証コマンド、完了条件)",
          ),
        ),
        loopBlock(
          "実装と検証",
          [
            step(
              "generate",
              "実装する",
              "計画に従って変更を実装してください。再試行では前回の不合格の原因を確かめてから対応してください。",
              "実装した変更の内容と、動作確認の結果",
            ),
            step(
              "gate",
              "検証する",
              "実装が計画の完了条件をすべて満たしているか、ビルド・テスト等の検証が通っているかを判定してください。",
            ),
          ],
          3,
          "完了条件をすべて満たし、検証(ビルド・テスト)が通っている",
        ),
        stepBlock(
          step(
            "review",
            "最終レビュー",
            "変更全体をレビューして、バグ・リグレッションのリスク・規約違反を重要度順に指摘してください。",
            "重要度順のレビュー指摘と、残存リスクの一覧",
          ),
        ),
      ],
    }),
  },
  {
    id: "report",
    name: "調査レポート作成",
    tagline: "調査 → 構成 → 執筆・検証",
    description: "出典を集め、事実と推測を分けてレポートを書き、主張の根拠を点検します。",
    build: () => ({
      id: createId(),
      name: "調査レポート作成",
      description: "テーマを調査し、構成立てされたレポートを品質チェック付きで作成する。",
      context: "読み手は前提知識のない関係者。事実と推測を明確に区別し、出典・根拠を示すこと。",
      blocks: [
        stepBlock(
          step(
            "research",
            "テーマを調査する",
            "テーマについて重要な事実・データ・論点を収集し、出典とあわせて整理してください。",
            "論点ごとに整理された調査メモ(出典付き)",
          ),
        ),
        stepBlock(
          step(
            "plan",
            "レポート構成を作る",
            "調査結果をもとに、レポートの章立てと各章で伝える要点を決めてください。",
            "章立てと各章の要点",
          ),
        ),
        loopBlock(
          "執筆と品質チェック",
          [
            step(
              "generate",
              "レポートを書く",
              "構成に従ってレポート本文を執筆してください。前回のチェックで不合格だった場合は、修正指示に対応してください。",
              "レポート本文(Markdown)",
            ),
            step(
              "gate",
              "品質をチェックする",
              "主要な主張を原典と照合し、事実と推測の混同や根拠の欠落を確認してください。省略された本文は原資料を確認できない限り未検証として扱ってください。",
            ),
          ],
          3,
          "構成どおりで、事実と推測が区別され、主要な主張に根拠が示されている",
        ),
      ],
    }),
  },
  {
    id: "review-only",
    name: "差分のレビュー",
    tagline: "レビューのみ",
    description: "コードを変更せず、確認できた問題と懸念を根拠付きで整理します。",
    build: () => ({
      id: createId(),
      name: "差分のレビュー",
      description: "実装は変更せず、既存の差分をレビューする依頼で使う。",
      context: "レビュー中は対象を編集しない。指摘は正しさとリグレッションを優先する。",
      blocks: [
        stepBlock(
          step(
            "review",
            "差分と影響範囲をレビューする",
            "差分と呼び出し元、既存テストを調べ、壊れる具体例を探してください。確認済みの問題と未検証のリスクを分け、問題が見つからない場合も確認範囲を示してください。",
            "重要度順の指摘、根拠となるファイルと行、再現条件、残る不明点",
          ),
        ),
      ],
    }),
  },
];
