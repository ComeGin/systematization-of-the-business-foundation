import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { caseArticleJsonLd } from "@/modules/seo/lib/jsonld";

// jsonld.ts が代表の名前のために読む about.ts は、.astro の部品（legal）を読む。node の単体テストでは名前だけに差し替える
vi.mock("@/modules/site-content/about", () => ({ author: { name: "代表" } }));
import {
  CASES,
  COMMENT_HEADING,
  OUTCOME_HEADING,
  caseCompanyLine,
  casePeriodLine,
  caseHasOfficialSite,
  caseSiteLinkName,
  caseSupportLine,
  publishedCases,
  type CaseStudy,
} from "@/modules/site-content/cases";

// 実績（導入事例）のデータ（設計書 2026-12-16-story-scroll-redesign-design.md §9.1。2026-12-19 の Task 12）。
// - 掲載許可（permission: 'granted'）が付いた件だけを画面に出す（架空の社名・数値を出さない。GL §8.4）。
// - 言葉を変えていないこと: 原文（2026-12-16-story-scroll-cases-source.md）の段落と、和欧間のスペースを取り除いて一字ずつ比べる。
//   承認済みの違いは 2 つだけで、比べる前に戻す: 欧文だけを囲む「 (GAS) 」→「（GAS）」（SP-K01・SP-K07）、
//   原文の社名「SHO-RISE MOTOR PROJECT」→ 画面の「SHO-RISE」（2026-12-18 のユーザーの指示）。

const SOURCE = fileURLToPath(
  new URL(
    "../../../../../docs/superpowers/specs/2026-12-16-story-scroll-cases-source.md",
    import.meta.url,
  ),
);

/** 和文と英数字の間の半角スペースを取り除く（Task 12 の brief の正規化） */
const SPACE =
  /(?<=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー（）「」、。]) | (?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー（）「」、。])/gu;
const normalize = (text: string) => text.replace(SPACE, "");

/** 原文の 1 社ぶん（「## 社名」の節の「### 導入事例」の下）の段落 */
function sourceParagraphs(markdown: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const sections = markdown.split(/^## /m).slice(1);
  for (const section of sections) {
    const [heading = "", ...rest] = section.split("\n");
    const body = rest.join("\n").split(/^### 導入事例\s*$/m)[1] ?? "";
    const paragraphs = body
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && line !== "---" && !line.startsWith("#"));
    out.set(heading.trim(), paragraphs);
  }
  return out;
}

/** こちらのデータを、原文と同じ段落の並び・記号に組み直す */
function ourParagraphs(c: CaseStudy): string[] {
  return [
    c.title,
    caseCompanyLine(c),
    caseSupportLine(c),
    `■ ${c.challengeHeading}`,
    c.challenge,
    `■ ${c.approachHeading}`,
    c.approach,
    `■ ${OUTCOME_HEADING}`,
    c.outcome,
    `【${COMMENT_HEADING}】`,
    c.comment,
  ];
}

/** 承認済みの違いを原文の形へ戻してから、スペースを取り除く */
const ours = (text: string) =>
  normalize(text.replace(/ ?\(([A-Za-z0-9]+)\) ?/g, "（$1）"));
const theirs = (text: string) =>
  normalize(text.replaceAll("SHO-RISE MOTOR PROJECT", "SHO-RISE"));

/** 原文の節の見出し（社名）。SHO-RISE は節の見出しがもう「SHO-RISE」 */
const SECTION: Record<CaseStudy["id"], string> = {
  keizu: "合同会社ケイズ",
  egnity: "株式会社エグニティー",
  "sho-rise": "SHO-RISE",
};

const make = (
  id: CaseStudy["id"],
  permission: CaseStudy["permission"],
): CaseStudy => ({
  ...CASES.find((c) => c.id === id)!,
  permission,
});

describe("CASES", () => {
  describe("正常系", () => {
    it("3 件（keizu・egnity・sho-rise の順）がすべて granted", () => {
      expect(CASES.map((c) => [c.id, c.permission])).toEqual([
        ["keizu", "granted"],
        ["egnity", "granted"],
        ["sho-rise", "granted"],
      ]);
    });

    it("sho-rise の社名は「SHO-RISE」で、本文の中の社名も「SHO-RISE 様」（原文の「SHO-RISE MOTOR PROJECT」を使わない）", () => {
      const shoRise = CASES.find((c) => c.id === "sho-rise")!;
      expect(shoRise.company).toBe("SHO-RISE");
      expect(shoRise.challenge).toContain("SHO-RISE 様");
      for (const text of ourParagraphs(shoRise))
        expect(text).not.toContain("MOTOR PROJECT");
    });

    it("各段落は、和欧間のスペースを取り除くと原文と一字ずつ同じ", () => {
      const source = sourceParagraphs(readFileSync(SOURCE, "utf8"));
      for (const c of CASES) {
        const paragraphs = source.get(SECTION[c.id]);
        expect(paragraphs, c.id).toBeDefined();
        expect(ourParagraphs(c).map(ours), c.id).toEqual(
          paragraphs!.map(theirs),
        );
      }
    });

    it("期間はユーザーの回答（CAS-16）のとおりで、行は「期間：」で始まる", () => {
      expect(CASES.map(casePeriodLine)).toEqual([
        "期間：2025年12月〜2026年9月",
        "期間：2025年9月〜2026年9月",
        "期間：2026年8月〜2026年11月",
      ]);
    });

    it("ロゴはケイズと SHO-RISE だけ。エグニティーは社名の文字で見せる（null）。外部リンクは 3 件とも持つ（ケイズは公式サイト、エグニティーは Amazon の販売ページ、SHO-RISE は Instagram）", () => {
      // 2026-12-20（U5）: url と urlLabel を site（url・label・kind）の 1 つにまとめた。比べる値は同じで、種別（kind）も固定する
      expect(CASES.map((c) => [c.id, c.logo, c.site])).toEqual([
        ["keizu", "keizu", { url: "https://keizub.com/", label: "公式サイト", kind: "official" }],
        [
          "egnity",
          null,
          {
            url: "https://www.amazon.co.jp/s?k=E%26K726&ref=bl_dp_s_web_0",
            label: "Amazon の販売ページ",
            kind: "other",
          },
        ],
        [
          "sho-rise",
          "sho-rise",
          { url: "https://www.instagram.com/sho_rise_drift/", label: "Instagram", kind: "other" },
        ],
      ]);
    });

    it("外部リンクの名前は行き先（詳細も一覧も同じ）: 公式サイト・Amazon の販売ページ・Instagram。社名は含めない", () => {
      expect(CASES.map(caseSiteLinkName)).toEqual([
        "公式サイト",
        "Amazon の販売ページ",
        "Instagram",
      ]);
      for (const c of CASES) expect(caseSiteLinkName(c)).not.toContain(c.company);
    });

    it("会社の公式サイトは keizu だけ（販売ページ・Instagram は会社の URL ではない）", () => {
      expect(CASES.map(caseHasOfficialSite)).toEqual([true, false, false]);
    });

    it("社名と業種の文（caseCompanyLine）は外部リンクの名前を含まない（リンクにしない普通の文）", () => {
      for (const c of CASES) {
        expect(caseCompanyLine(c)).not.toContain(caseSiteLinkName(c)!);
        expect(caseCompanyLine(c)).toMatch(new RegExp(`^${c.company} 様（業種：`));
      }
    });
  });

  describe("異常系", () => {
    it("空入力: url が null の件は外部リンクの名前も null で、公式サイトでもない（リンクを出さない）", () => {
      const none: CaseStudy = { ...CASES[0]!, site: null };
      expect(caseSiteLinkName(none)).toBeNull();
      expect(caseHasOfficialSite(none)).toBe(false);
    });

    // 2026-12-20（U5。U1 のレビューの Minor 1）: 以前の「url が null なら urlLabel があっても名前は null」は、url と名前を 1 つの site にまとめて
    // 型の上で起こらなくなった。代わりに、公式サイトかどうかを名前ではなく種別で決めること（名前を言い換えても about.url が消えない）を確かめる
    it("入力: 名前を「公式サイト」以外に言い換えても、種別が official なら公式サイトのまま（逆に名前が「公式サイト」でも other なら公式サイトではない）", () => {
      const keizu = CASES[0]!;
      const renamed: CaseStudy = { ...keizu, site: { ...keizu.site!, label: "ケイズのサイト" } };
      expect(caseHasOfficialSite(renamed)).toBe(true);
      expect(caseSiteLinkName(renamed)).toBe("ケイズのサイト");
      const other: CaseStudy = { ...keizu, site: { ...keizu.site!, kind: "other" } };
      expect(caseSiteLinkName(other)).toBe("公式サイト");
      expect(caseHasOfficialSite(other)).toBe(false);
    });

    it("空入力: 原文のファイルの段落が 0 なら、比べる段落が足りず失敗する", () => {
      const source = sourceParagraphs("");
      expect(source.size).toBe(0);
      expect(() =>
        expect(ourParagraphs(CASES[0]!).map(ours)).toEqual(
          (source.get(SECTION.keizu) ?? []).map(theirs),
        ),
      ).toThrow();
    });
  });
});

describe("caseCompanyLine", () => {
  describe("正常系", () => {
    it("所在地のある件は「 / 所在地：」を足す（原文の形）", () => {
      expect(CASES.map(caseCompanyLine)).toEqual([
        "合同会社ケイズ 様（業種：就労継続支援B型事業所の運営）",
        "株式会社エグニティー 様（業種：物販事業 / 所在地：三重県）",
        "SHO-RISE 様（業種：ドリフトシミュレーター体験施設の運営）",
      ]);
    });
  });

  describe("異常系", () => {
    it("空入力: 業種が空でも括弧の形は崩れない", () => {
      expect(
        caseCompanyLine({ ...CASES[0]!, industry: "", location: null }),
      ).toBe("合同会社ケイズ 様（業種：）");
    });
  });
});

describe("casePeriodLine", () => {
  describe("異常系", () => {
    it("空入力: 期間が null なら null（画面に出さない）", () => {
      expect(casePeriodLine({ ...CASES[0]!, period: null })).toBeNull();
    });
  });
});

describe("publishedCases", () => {
  describe("正常系", () => {
    it("granted だけを、元の順のまま返す", () => {
      const cases = [
        make("sho-rise", "granted"),
        make("egnity", "pending"),
        make("keizu", "granted"),
      ];
      expect(publishedCases(cases).map((c) => c.id)).toEqual([
        "sho-rise",
        "keizu",
      ]);
    });

    it("既定（CASES）では 3 件とも出る", () => {
      expect(publishedCases().map((c) => c.id)).toEqual([
        "keizu",
        "egnity",
        "sho-rise",
      ]);
    });
  });

  describe("異常系", () => {
    it("入力: permission が pending のものは publishedCases に出ない", () => {
      expect(
        publishedCases([make("keizu", "pending")]).map((c) => c.id),
      ).toEqual([]);
    });

    it("入力: permission が不明な値の件は返さない", () => {
      const odd = {
        ...make("keizu", "granted"),
        permission: "yes",
      } as unknown as CaseStudy;
      expect(publishedCases([odd])).toEqual([]);
    });

    it("空入力: 空の配列なら空を返す", () => {
      expect(publishedCases([])).toEqual([]);
    });
  });
});

describe("caseArticleJsonLd", () => {
  const url = new URL("https://comegin.com/cases/keizu/");
  const keizu = CASES[0]!;

  describe("正常系", () => {
    it("@type は Article で、見出しは画面の h1（導入事例の見出し）、主題は支援した会社", () => {
      const data = caseArticleJsonLd(keizu, url) as Record<string, unknown>;
      expect(data["@type"]).toBe("Article");
      expect(data.headline).toBe(keizu.title);
      expect(data.mainEntityOfPage).toBe("https://comegin.com/cases/keizu/");
      expect(data.about).toEqual({
        "@type": "Organization",
        name: "合同会社ケイズ",
        url: "https://keizub.com/",
      });
    });

    it("Review・AggregateRating を含まない（自社サイトの自分についての声はレビューのリッチリザルトの対象外）", () => {
      for (const c of CASES) {
        const text = JSON.stringify(caseArticleJsonLd(c, url));
        expect(text).not.toMatch(/Review|AggregateRating|reviewRating/);
      }
    });
  });

  describe("異常系", () => {
    it("空入力: 外部リンクが無い件（url が null）は about に url を持たない", () => {
      const none: CaseStudy = { ...CASES[1]!, site: null };
      const data = caseArticleJsonLd(none, url) as { about: object };
      expect(data.about).toEqual({
        "@type": "Organization",
        name: "株式会社エグニティー",
      });
    });

    it("入力: 会社のサイトでない外部リンク（販売ページ・Instagram）は about の url にしない", () => {
      for (const c of [CASES[1]!, CASES[2]!]) {
        const data = caseArticleJsonLd(c, url) as { about: object };
        expect(data.about, c.id).toEqual({
          "@type": "Organization",
          name: c.company,
        });
      }
    });
  });
});
