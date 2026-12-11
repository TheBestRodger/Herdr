// Derived from Herdr App 0.1.18, defaults/mods/files/main.js (Apache-2.0).
// Share the preview's language aliases and theme with full editor tabs.
const LANG = {
  ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", cjs: "js",
  toml: "yaml", jsonc: "json", svelte: "html", vue: "html",
};

export function sourceOptions(path, t) {
  const ext = /\.([^.\/]+)$/.exec(path)?.[1].toLowerCase() ?? "txt";
  return {
    language: Object.hasOwn(LANG, ext) ? LANG[ext] : ext,
    syntax: {
      keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4,
      type: t.ansi3, number: t.ansi1, constant: t.ansi6,
    },
  };
}
