---
description: Capture a counter story, gotcha or confirmed fact before it is forgotten
argument-hint: [what happened, in your own words]
allowed-tools: Read, Edit, Write, Bash, Grep, mcp__Notion__notion-fetch, mcp__Notion__notion-search
---

Capture: **$ARGUMENTS**

The Blog Copy SOP calls first-hand counter stories "the highest-value Canyon Edge
details." They are also the ones that evaporate. A detail nobody writes down
within a day or two is gone, and with it the one thing a national content site
cannot copy.

This command exists to make capture take fifteen seconds.

## 1. Work out what kind of item this is

- **Story or gotcha** — something that happened. A mix-up, a save, a compatibility surprise, a customer mistake that cost a reorder.
- **Hard fact** — a lead time, spec, dimension, thickness, box count, ventilation figure.
- **Product or brand** — Canyon stocks something the fact bank does not name.

## 2. Fill the gaps, briefly

Ask only for what is genuinely missing, and ask everything in **one** message.
Interrogating the user is how this stops getting used.

For a story, the fields that make it usable later:

- **What happened**, in one or two sentences
- **The date**, or roughly when. Undated stories go stale invisibly
- **The product involved**, specifically. "Ascend 7 inch plank" beats "siding"
- **What it cost or how it resolved**. A story with no outcome is an anecdote
- **The lesson a contractor would take from it**

If the user already gave enough, do not ask anything. Just file it.

## 3. Decide where it goes

**Confirmed facts go in the fact bank.** A number Branden states directly is
confirmed by definition. Tell them to add it to the Notion page "Canyon Edge Fact
Bank," then run `/context-refresh`. Offer the exact markdown to paste.

**Anything uncertain goes to the intake queue.** Append to
`content/fact-bank-intake.md` under the right section, with today's date and the
source. Never move something into `context/fact-bank.md` directly: that file is a
compiled cache and `/context-refresh` overwrites it.

## 4. Write it down

Append to `content/fact-bank-intake.md` in the existing table format. Keep the
house style: no em dashes, no Oxford commas.

**Never record a customer or company name.** The fact bank's do-not-publish rule
forbids naming a customer without written permission, and a name in a file is a
name that can leak into a draft later. Write "a contractor" or "a homeowner."

## 5. Confirm and connect

Tell the user in one line what was captured and where.

Then, if it is genuinely relevant, say which existing or planned post it
strengthens. Run `npm run dupe -- "the topic"` to check. A gotcha that makes an
existing post better is worth more than a new post, and the point of capturing
is using it, not filing it.
