# Page Max Video

Web ページ内の動画プレイヤーを、ボタン 1 つでタブの表示領域いっぱいに拡大するブラウザ拡張です。Firefox、Chrome、Edge に対応します。

OS のフルスクリーンとは違い、ブラウザのタブやウィンドウはそのまま残ります。動画を大きく見ながら、別のタブやウィンドウを並べて使いたいときに向いています。

## 機能

- 動画の上にマウスを載せると、右上に拡大ボタンが出ます。
- ボタンを押すと、プレイヤーがページ内いっぱいに広がります。
- 拡大中は同じボタンか `Esc` キーで元のサイズに戻ります。
- iframe で埋め込まれたプレイヤー（YouTube の埋め込みなど）は iframe ごと拡大します。
- プレイヤー独自のコントロール（再生バーなど）は、できるかぎり一緒に拡大します。
- Shadow DOM の中にある動画にも対応します。

## 使い方

1. 動画のあるページを開きます。
2. 動画の上にマウスを載せます。右上にボタンが出ます。
3. ボタンを押すと拡大します。
4. もう一度ボタンを押すか、`Esc` を押すと元に戻ります。

ボタンはマウスを約 2.5 秒動かさないと自動で隠れます。マウスを動かすとまた出ます。

## インストール

まず拡張を組み立てます。Python 3 だけで動きます。

```sh
git clone <このリポジトリ>
cd page-max-video
python3 build.py
```

`build/firefox/` と `build/chrome/` ができます。

### Firefox

1. `about:debugging#/runtime/this-firefox` を開きます。
2. 「一時的なアドオンを読み込む」を押し、`build/firefox/manifest.json` を選びます。

一時的なアドオンは Firefox を再起動すると消えます。

### Chrome / Edge

1. `chrome://extensions`（Edge は `edge://extensions`）を開きます。
2. 「デベロッパー モード」を有効にします。
3. 「パッケージ化されていない拡張機能を読み込む」を押し、`build/chrome/` フォルダを選びます。

### 対応環境

- Firefox 109 以降
- Chrome 111 以降、Edge 111 以降

## 制限事項

- 対象は `<video>` 要素です。`<audio>` や、Flash など `<video>` を使わないプレイヤーは対象外です。
- 幅 160px・高さ 90px より小さい動画にはボタンを出しません。サムネイルのプレビュー動画などに反応しないためです。
- OS のフルスクリーン表示中はボタンを出しません。
- プレイヤー本体は「動画とほぼ同じ大きさの親要素」として推定しています。推定が外れるサイトでは、コントロールが隠れたりレイアウトが崩れたりすることがあります。
- `about:` や `chrome://` のページ、各ブラウザの拡張ストアなど、ブラウザが拡張の動作を禁止しているページでは動きません。

## プライバシー

この拡張はデータを収集しません。外部への通信も行いません。すべての処理はブラウザ内で完結します。

全サイトで動画を検出するため、すべてのウェブサイトへのアクセス権限を要求します。この権限は、ページ内の動画を見つけて表示スタイルを切り替えるためだけに使います。

## しくみ

コードは全ブラウザ共通で、`manifest.json` だけをブラウザ別に用意しています。

| パス | 役割 |
| --- | --- |
| `src/content.js` | 全フレームで動く content script。動画の検出、ボタンの表示、拡大と復元を行います。 |
| `src/content.css` | 拡大時に適用するスタイル。 |
| `src/background.js` | iframe と親ページの間のメッセージを中継します。 |
| `src/icon.svg`、`src/icons/` | アイコン。Chrome は SVG を使えないので PNG も置いています。 |
| `manifests/firefox.json` | Firefox 用の定義（Manifest V2）。 |
| `manifests/chrome.json` | Chrome / Edge 用の定義（Manifest V3）。 |
| `build.py` | 上記を組み合わせて `build/` と提出用 zip を作ります。 |
| `tools/make_icons.py` | PNG アイコンを生成します。 |

拡大は次の手順で行います。

1. マウス位置にある `<video>` を探します。
2. 動画とほぼ同じ大きさの祖先要素まで遡り、それをプレイヤー本体とみなします。
3. プレイヤー本体に `position: fixed` で画面全体を覆うスタイルを当てます。
4. 祖先要素の `transform` や `overflow` などを一時的に無効にします。これらが残っていると `position: fixed` が画面基準にならないためです。
5. 動画が iframe の中にある場合は、親ページに通知して iframe 自体も同じ方法で拡大します。

スタイルは `data-pmv` 属性の付け外しで切り替えます。復元時は属性を外すだけなので、ページ本来のスタイルには手を加えません。

### iframe の扱い

iframe の中の動画を拡大するときは、親ページ側でその iframe 自体も拡大する必要があります。親が「どの iframe からの依頼か」を知る手段は `postMessage` しかありませんが、`postMessage` はページ上のスクリプトも送れます。そこで、使い捨ての乱数を `postMessage` と拡張専用の経路（background 経由）の両方で送り、両方が揃ったときだけ親が動くようにしています。ページ側のスクリプトが勝手に iframe を拡大させることはできません。

## 開発

`src/` か `manifests/` を編集したら `python3 build.py` を実行し、ブラウザの拡張管理画面で再読み込みします。

バージョンは `build.py` の `VERSION` で管理します。両ブラウザの `manifest.json` に同じ値が入ります。

提出用の zip は `web-ext-artifacts/` にできます。

- `page-max-video-firefox-<version>.zip` は addons.mozilla.org 用です。
- `page-max-video-chrome-<version>.zip` は Chrome ウェブストアと Edge アドオンの両方に使えます。

`src/icon.svg` を変えたときは、`tools/make_icons.py` の図形定義も合わせて変え、`python3 tools/make_icons.py` で PNG を作り直します。

## 不具合の報告

うまく動かないサイトを見つけたら、その URL と症状を添えて issue を作成してください。

## ライセンス

[MIT](LICENSE)
