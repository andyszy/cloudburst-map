import { expect, it } from "vitest";
import { languageFor } from "./i18n";

it("uses the first supported language, ignoring regional variants", () => {
  expect(languageFor(["de-DE", "pt-BR", "es"])).toBe("pt");
  expect(languageFor(["en-GB", "ja"])).toBe("en");
  expect(languageFor(["ko-KR"])).toBe("en");
});

it("honors explicit Chinese scripts before inferring them from region", () => {
  expect(languageFor(["zh-HK"])).toBe("zh-Hant");
  expect(languageFor(["zh-CN"])).toBe("zh-Hans");
  expect(languageFor(["zh-Hant-CN"])).toBe("zh-Hant");
  expect(languageFor(["zh-Hans-TW"])).toBe("zh-Hans");
});
