# Omnisearch JA

[Omnisearch](https://github.com/scambier/obsidian-omnisearch) に日本語の部分一致検索を追加したフォークです。本家の使い方は [README.md](README.md) を参照してください。

## 日本語の検索例

日本語の検索語は、入力した文字がその順に続く箇所に一致します。半角または全角のスペースで区切ると、すべての検索語を含むノートが順序を問わず見つかります。

| 検索語 | 一致する例 | 一致しない例 |
| --- | --- | --- |
| `東京大学` | 東京大学図書館 | 東京工業大学 |
| `東京 大学` | 東京工業大学、大学で学び、東京で働く | 東京駅 |
| `ケーキ` | ショートケーキ | ショートブレッド |

検索結果の順位を決めるときは、`Intl.Segmenter` で日本語を単語に分け、MiniSearch で単語の一致を評価します。単語の途中でも、検索語がそのまま含まれていれば検索結果に残ります。

## ビルドとインストール

リポジトリのルートで次のコマンドを実行します。

```sh
pnpm install --frozen-lockfile
node build-ja.mjs
```

`build-ja.mjs` は本家と同じ `pnpm run build` を実行し、生成した `dist/manifest.json` の表示名だけを `Omnisearch JA` に変更します。

`dist/` の `main.js`、`manifest.json`、`styles.css` を保管庫の `.obsidian/plugins/omnisearch/` にコピーし、Obsidian を再起動します。初回はインデックスの作成が終わってから検索してください。

プラグイン ID は本家と同じ `omnisearch` です。既存の設定やホットキーを引き継げますが、本家と日本語版を同じ保管庫で併用することはできません。Obsidian から本家の更新を適用すると、日本語版が上書きされます。
