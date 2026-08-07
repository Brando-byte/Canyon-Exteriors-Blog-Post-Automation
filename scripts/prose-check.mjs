#!/usr/bin/env node
/**
 * Two-tier prose check for Canyon drafts.
 *
 *   node scripts/prose-check.mjs .scratch/my-draft.md
 *   node scripts/prose-check.mjs --json draft.md
 *
 * FIRST ORDER  vocabulary. Banned phrases, AI tells, house-style violations.
 *              These are the ones a phrase list already catches.
 *
 * SECOND ORDER structure and rhythm. Question-cadence headings, metronomic
 *              sentence length, repeated paragraph openers, hedge stacking,
 *              uniform list items. A draft can score zero on the phrase list
 *              and still read like a generator wrote it, because a vocabulary
 *              swap does not change the shape of the prose.
 *
 * The second-order idea is adapted from claude-blog (MIT, AgriciDaniel), which
 * adapts it in turn from impeccable (Apache 2.0, Paul Bakaus). See docs/SEO.md
 * for attribution.
 *
 * The change made here: upstream treats second-order review as something a
 * model reads a draft and judges. Rhythm is precisely what a model is worst at
 * seeing in its own output, so this computes it instead. Deterministic, no
 * tokens, and it cannot talk itself out of a finding.
 *
 * House-style violations FAIL. Structural findings are ADVISORY: a pattern that
 * fits the material is not a defect, and the writer decides.
 */

import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

// --- First-order vocabulary ---------------------------------------------------

/** From context/brand-core.md and the Blog Copy SOP anti-AI rules. */
const BANNED = {
  "AI tell": [
    "elevate", "unlock", "game-chang", "seamless", "robust", "look no further",
    "rest assured", "nestled", "in today's", "when it comes to", "dive into",
    "deep dive", "delve", "harness the power", "cutting-edge", "state-of-the-art",
    "tapestry", "multifaceted", "revolutioniz", "transformative", "navigate the",
    "in the ever-evolving", "it's worth noting", "it is worth mentioning",
  ],
  "corporate jargon": [
    "synergy", "leverage", "utilize", "optimize", "innovative", "comprehensive",
    "best-in-class", "holistic", "streamline",
  ],
  salesy: [
    "best deal", "act now", "don't miss out", "limited time", "hurry",
    "unbeatable", "amazing offer",
  ],
  stiff: [
    "please don't hesitate", "as per", "moving forward", "at this point in time",
    "it's important to note", "it is important to note", "with that in mind",
    "furthermore", "moreover",
  ],
};

const HEDGES = [
  "may", "might", "often", "typically", "generally", "usually", "perhaps",
  "somewhat", "likely", "possibly", "arguably", "relatively", "fairly",
  "could", "seems", "tends to",
];

const SUMMARY_OPENERS = [
  "the key insight", "the bottom line", "simply put", "in essence",
  "at the end of the day", "the takeaway is", "what this means is",
];

// --- Parsing ------------------------------------------------------------------

function parse(markdown) {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const headings = [];
  const paragraphs = [];
  const listItems = [];

  let buffer = [];
  let bufferStart = 0;
  let inCode = false;

  const flush = () => {
    if (buffer.length) {
      paragraphs.push({ line: bufferStart + 1, text: buffer.join(" ").trim() });
      buffer = [];
    }
  };

  lines.forEach((raw, index) => {
    const line = raw.trim();

    if (/^```/.test(line)) {
      inCode = !inCode;
      flush();
      return;
    }
    if (inCode) return;

    if (line === "") {
      flush();
      return;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flush();
      headings.push({ line: index + 1, level: heading[1].length, text: heading[2].trim() });
      return;
    }

    const item = line.match(/^(?:[-*+]|\d+[.)])\s+(.*)$/);
    if (item) {
      flush();
      listItems.push({ line: index + 1, text: item[1].trim() });
      return;
    }

    // Skip tables and blockquote markers, which are not prose rhythm.
    if (line.startsWith("|") || line.startsWith(">")) {
      flush();
      return;
    }

    if (buffer.length === 0) bufferStart = index;
    buffer.push(line);
  });
  flush();

  return { lines, headings, paragraphs, listItems };
}

function stripInline(text) {
  return text
    .replace(/`[^`]*`/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_]{1,3}/g, "")
    .trim();
}

function sentencesOf(text) {
  return stripInline(text)
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 1);
}

const wordCount = (text) => (text.trim() ? text.trim().split(/\s+/).length : 0);

function stats(values) {
  if (values.length === 0) return { n: 0, mean: 0, stdev: 0, cv: 0 };
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  const stdev = Math.sqrt(variance);
  return { n: values.length, mean, stdev, cv: mean ? stdev / mean : 0 };
}

// --- Checks -------------------------------------------------------------------

function firstOrder(markdown, lines) {
  const findings = [];
  const lower = markdown.toLowerCase();

  for (const [category, terms] of Object.entries(BANNED)) {
    for (const term of terms) {
      let from = 0;
      for (;;) {
        const at = lower.indexOf(term, from);
        if (at === -1) break;
        const line = markdown.slice(0, at).split("\n").length;
        findings.push({ category, term, line, context: lines[line - 1]?.trim().slice(0, 90) });
        from = at + term.length;
      }
    }
  }
  return findings;
}

function houseStyle(markdown, lines) {
  const violations = [];

  lines.forEach((line, index) => {
    if (line.includes("—")) {
      violations.push({ rule: "em dash", line: index + 1, context: line.trim().slice(0, 90) });
    }
    // Oxford comma: "A, B, and C" where B is a short noun phrase.
    //
    // The trap is a contrastive clause like "off that, not off square footage,
    // or you will run short", which has the same comma shape but is not a list.
    // Requiring the middle item to be short and to not open with a clause
    // starter removes almost all of those.
    const oxford = line.match(/\w+\s*,\s+([^,]{2,35}),\s+(and|or)\s+\w+/i);
    if (oxford) {
      const middle = oxford[1].trim();
      const startsClause = /^(not|but|so|which|that|if|when|then|though|although|because|while|you|we|i|it|they|he|she|there|this|these)\b/i.test(middle);
      const isShortPhrase = middle.split(/\s+/).length <= 5;
      if (!startsClause && isShortPhrase) {
        violations.push({
          rule: "possible Oxford comma",
          line: index + 1,
          context: oxford[0].slice(0, 90),
        });
      }
    }
  });

  return violations;
}

function secondOrder({ headings, paragraphs, listItems }) {
  const observations = [];

  // 1. Question-cadence headings.
  const body = headings.filter((heading) => heading.level >= 2);
  const questions = body.filter((heading) => heading.text.endsWith("?"));
  if (body.length >= 3 && questions.length / body.length > 0.6) {
    observations.push({
      pattern: "question-cadence headings",
      detail: `${questions.length} of ${body.length} body headings are questions.`,
      why: "An all-question heading set reads formulaic. The SOP wants at least one question heading, not mostly questions.",
      lines: questions.map((heading) => heading.line),
    });
  }

  // 2. Repeated heading openers.
  const headingOpeners = new Map();
  for (const heading of body) {
    const first = stripInline(heading.text).split(/\s+/)[0]?.toLowerCase();
    if (!first) continue;
    if (!headingOpeners.has(first)) headingOpeners.set(first, []);
    headingOpeners.get(first).push(heading.line);
  }
  for (const [word, at] of headingOpeners) {
    if (at.length >= 3) {
      observations.push({
        pattern: "repeated heading opener",
        detail: `${at.length} headings start with "${word}".`,
        why: "Mechanical section transitions. Vary them unless the sequence is the point.",
        lines: at,
      });
    }
  }

  // 3. Repeated paragraph openers.
  const paraOpeners = new Map();
  for (const paragraph of paragraphs) {
    const first = stripInline(paragraph.text).split(/\s+/)[0]?.toLowerCase().replace(/[^a-z']/g, "");
    if (!first) continue;
    if (!paraOpeners.has(first)) paraOpeners.set(first, []);
    paraOpeners.get(first).push(paragraph.line);
  }
  for (const [word, at] of paraOpeners) {
    if (at.length >= 3) {
      observations.push({
        pattern: "repeated paragraph opener",
        detail: `${at.length} paragraphs start with "${word}".`,
        why: 'The "Here\'s why / Here are five" habit. Reads templated once it repeats.',
        lines: at,
      });
    }
  }

  // 4. Sentence rhythm. Low variation is the metronome tell.
  const allSentences = paragraphs.flatMap((paragraph) =>
    sentencesOf(paragraph.text).map((sentence) => ({ sentence, line: paragraph.line })),
  );
  const lengths = allSentences.map((entry) => wordCount(entry.sentence));
  const sentenceStats = stats(lengths);

  if (sentenceStats.n >= 8 && sentenceStats.cv < 0.35) {
    observations.push({
      pattern: "metronomic sentence length",
      detail: `${sentenceStats.n} sentences, mean ${sentenceStats.mean.toFixed(1)} words, variation ${(sentenceStats.cv * 100).toFixed(0)}%.`,
      why: "The SOP asks for varied sentence length. Under about 35% variation the prose reads flat. Break some lines short.",
      lines: [],
    });
  }

  // Runs of similarly-sized consecutive sentences.
  let runStart = 0;
  for (let index = 1; index <= lengths.length; index += 1) {
    const similar = index < lengths.length && Math.abs(lengths[index] - lengths[index - 1]) <= 2;
    if (!similar) {
      const runLength = index - runStart;
      if (runLength >= 5) {
        observations.push({
          pattern: "flat rhythm run",
          detail: `${runLength} consecutive sentences within 2 words of each other (around ${lengths[runStart]} words).`,
          why: "A stretch with no rhythm change. Cut one short or merge two.",
          lines: [allSentences[runStart].line],
        });
      }
      runStart = index;
    }
  }

  // 5. Three-clause rhythm: consecutive sentences each carrying two commas.
  //
  // Note the `<=` bound: the run has to be flushed after the final sentence too,
  // or a draft that keeps the cadence all the way to the end never reports it,
  // which is exactly the draft that most needs the warning.
  let clauseRun = 0;
  let clauseStart = null;
  for (let index = 0; index <= allSentences.length; index += 1) {
    const entry = allSentences[index];
    const commas = entry ? (entry.sentence.match(/,/g) || []).length : -1;
    if (commas === 2) {
      if (clauseRun === 0) clauseStart = entry.line;
      clauseRun += 1;
    } else {
      if (clauseRun >= 3) {
        observations.push({
          pattern: "three-clause rhythm",
          detail: `${clauseRun} consecutive sentences built as clause, clause, clause.`,
          why: "A cadence that survives any vocabulary edit. Restructure one or two.",
          lines: [clauseStart],
        });
      }
      clauseRun = 0;
    }
  }

  // 6. Hedge stacking.
  const hedgePattern = new RegExp(`\\b(${HEDGES.join("|")})\\b`, "gi");
  for (const paragraph of paragraphs) {
    const text = stripInline(paragraph.text);
    const found = text.match(hedgePattern) || [];
    const words = wordCount(text);
    if (found.length >= 3 && words < 90) {
      observations.push({
        pattern: "hedge stacking",
        detail: `${found.length} hedges in ${words} words: ${[...new Set(found.map((h) => h.toLowerCase()))].join(", ")}.`,
        why: "Stacked hedges read evasive. Canyon's voice is Real, Reliable, Straight. Say the thing or leave it out.",
        lines: [paragraph.line],
      });
    }
  }

  // 7. False-balance framing.
  for (const paragraph of paragraphs) {
    const match = stripInline(paragraph.text).match(/\b(while [^.,]{5,60},|on the one hand|on the other hand)\b/i);
    if (match) {
      observations.push({
        pattern: "false-balance framing",
        detail: `"${match[0].slice(0, 60)}"`,
        why: "Only earns its place when the contrast is real. Otherwise it is filler shaped like analysis.",
        lines: [paragraph.line],
      });
    }
  }

  // 8. Explicit summary openers.
  for (const paragraph of paragraphs) {
    const lower = stripInline(paragraph.text).toLowerCase();
    for (const opener of SUMMARY_OPENERS) {
      if (lower.includes(opener)) {
        observations.push({
          pattern: "explicit summary opener",
          detail: `"${opener}"`,
          why: "If the sentence after it stands on its own, the label is padding. Usually it does.",
          lines: [paragraph.line],
        });
      }
    }
  }

  // 9. Uniform list items.
  if (listItems.length >= 4) {
    const itemStats = stats(listItems.map((item) => wordCount(stripInline(item.text))));
    if (itemStats.mean >= 8 && itemStats.cv < 0.25) {
      observations.push({
        pattern: "symmetric list bloat",
        detail: `${itemStats.n} list items, mean ${itemStats.mean.toFixed(0)} words, variation ${(itemStats.cv * 100).toFixed(0)}%.`,
        why: "Items padded to matching length. Real points differ in how much evidence they need.",
        lines: [listItems[0].line],
      });
    }
  }

  // 10. Wrap-up questions.
  const wrapUps = paragraphs.filter((paragraph) => /\?\s*$/.test(stripInline(paragraph.text)));
  if (wrapUps.length >= 3) {
    observations.push({
      pattern: "repeated wrap-up questions",
      detail: `${wrapUps.length} paragraphs end on a question.`,
      why: 'The "Why does this matter?" habit. Keep one only if it moves the reader toward a decision.',
      lines: wrapUps.map((paragraph) => paragraph.line),
    });
  }

  return { observations, sentenceStats };
}

// --- Report -------------------------------------------------------------------

const argv = process.argv.slice(2);
const asJson = argv.includes("--json");
const target = argv.find((arg) => !arg.startsWith("--"));

if (!target) {
  console.error("Usage: node scripts/prose-check.mjs [--json] <draft.md>");
  process.exit(2);
}

const path = resolve(process.cwd(), target);
if (!existsSync(path)) {
  console.error(`No such file: ${path}`);
  process.exit(1);
}

const markdown = readFileSync(path, "utf8");
const parsed = parse(markdown);
const phrases = firstOrder(markdown, parsed.lines);
const style = houseStyle(markdown, parsed.lines);
const { observations, sentenceStats } = secondOrder(parsed);

const totalWords = parsed.paragraphs.reduce((sum, p) => sum + wordCount(stripInline(p.text)), 0);

if (asJson) {
  console.log(
    JSON.stringify(
      {
        file: target,
        words: totalWords,
        sentence_variation: Number((sentenceStats.cv * 100).toFixed(1)),
        house_style_violations: style,
        first_order: phrases,
        second_order: observations,
        blocking: style.length + phrases.length,
      },
      null,
      2,
    ),
  );
  process.exit(style.length + phrases.length > 0 ? 1 : 0);
}

console.log(`\nProse check: ${target}`);
console.log(`${totalWords} words, ${sentenceStats.n} sentences, ${(sentenceStats.cv * 100).toFixed(0)}% length variation\n`);
console.log("=".repeat(70));

console.log("\nHOUSE STYLE (must fix)\n");
if (style.length === 0) {
  console.log("  Clean. No em dashes, no Oxford commas detected.\n");
} else {
  for (const violation of style) {
    console.log(`  line ${violation.line}  ${violation.rule}`);
    console.log(`            ${violation.context}\n`);
  }
}

console.log("-".repeat(70));
console.log("\nFIRST ORDER: vocabulary (must fix)\n");
if (phrases.length === 0) {
  console.log("  Clean. No banned phrases or AI tells.\n");
} else {
  const byCategory = new Map();
  for (const finding of phrases) {
    if (!byCategory.has(finding.category)) byCategory.set(finding.category, []);
    byCategory.get(finding.category).push(finding);
  }
  for (const [category, findings] of byCategory) {
    console.log(`  ${category}:`);
    for (const finding of findings) {
      console.log(`    line ${finding.line}  "${finding.term}"`);
      console.log(`              ${finding.context}`);
    }
    console.log("");
  }
}

console.log("-".repeat(70));
console.log("\nSECOND ORDER: structure and rhythm (advisory)\n");
console.log("  These survive a vocabulary edit. A pattern that fits the material");
console.log("  is not a defect, so use judgment rather than fixing all of them.\n");

if (observations.length === 0) {
  console.log("  Nothing flagged.\n");
} else {
  for (const observation of observations) {
    const where = observation.lines.length ? `  (lines ${observation.lines.slice(0, 6).join(", ")}${observation.lines.length > 6 ? ", ..." : ""})` : "";
    console.log(`  ${observation.pattern}${where}`);
    console.log(`    ${observation.detail}`);
    console.log(`    ${observation.why}\n`);
  }
}

console.log("=".repeat(70));
const blocking = style.length + phrases.length;
if (blocking > 0) {
  console.log(`\n${blocking} blocking issue(s) and ${observations.length} advisory observation(s).\n`);
  process.exit(1);
}
console.log(`\nNo blocking issues. ${observations.length} advisory observation(s).\n`);
