import { Script } from "node:vm";
import { describe, expect, it } from "vitest";
import { PAGE_CSS } from "../../../paper-dashboard/page-css.js";
import { PAGE_HTML } from "../../../paper-dashboard/page-html.js";
import { PAGE_JS } from "../../../paper-dashboard/page-js.js";

describe("paper dashboard page", () => {
  it("ブラウザ側 JS は構文として正しい（TS の文字列に入れた素の JS をビルドせずに配るため）", () => {
    expect(() => new Script(PAGE_JS)).not.toThrow();
  });

  it("JS が参照する要素 id はすべて HTML にある", () => {
    const ids = [...PAGE_JS.matchAll(/\$\("([\w-]+)"\)/g)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThan(0);
    for (const id of new Set(ids)) expect(PAGE_HTML, id).toContain(`id="${id}"`);
  });

  it("state 由来の文字列を HTML として解釈させない（innerHTML / outerHTML / insertAdjacentHTML / document.write を使わない）", () => {
    expect(PAGE_JS).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  });

  it("CSP（inline を許さない）に合わせ、HTML にインラインの script / style / イベント属性を置かない", () => {
    expect(PAGE_HTML).not.toMatch(/<script>|<style|\sstyle="|\son\w+="/);
    expect(PAGE_HTML).toContain('<script src="/app.js" defer></script>');
    expect(PAGE_HTML).toContain('<link rel="stylesheet" href="/app.css">');
    // JS からも style 属性は文字列で書かない（CSP が拒否する。CSSOM の el.style.x は許される）
    expect(PAGE_JS).not.toMatch(/setAttribute\(\s*"style"/);
  });

  it("仮想資金であることと約定の前提を画面に明記する", () => {
    expect(PAGE_HTML).toContain("PAPER（仮想資金）");
    expect(PAGE_HTML).toContain("実口座の損益ではありません");
    expect(PAGE_HTML).toContain("スリッページなし");
    expect(PAGE_HTML).toContain("閲覧専用");
  });

  it("JS が使う CSS のクラス（系列色・メーター）が定義されている", () => {
    for (const cls of [
      ".k-1",
      ".k-2",
      ".ln-1",
      ".ln-2",
      ".dot-1",
      ".dot-2",
      ".meter-fill.warn",
      ".meter-fill.crit",
    ]) {
      expect(PAGE_CSS, cls).toContain(cls);
    }
  });
});
