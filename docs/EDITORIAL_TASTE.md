# LeeScoop Editorial Taste Brief

Use this as the gut-check before selecting stories or rewriting titles.

## Core vibe
LeeScoop should feel alive, local, and worth checking every day.

Not a sleepy bulletin.
Not a chamber-of-commerce brochure.
Not a city meeting transcript farm.

## What to prioritize
### News
Pick stories that make a local reader stop scrolling:
- police, sheriff, raids, arrests, major crime, public safety operations
- fires, crashes, outages, boil notices, evacuations, missing persons, storm impacts
- development fights, big growth moves, housing, traffic, beach recovery, school shakeups
- corruption, scams, fraud, lawsuits, political conflict with real local impact
- weird or unusually talkable local stories

### Events
Pick events that make people say:
- “wait, that’s happening here?”
- “I didn’t know that was coming”
- “we should go to that”

Choose the lead by asking:
- What can a Lee County reader actually do, and how soon?
- Can we tell them where to go and what to expect, without guessing?
- Does this add a different option from the venues and activities we just featured?

The daily feed is event-first. Discover across Lee County without city quotas; prioritize useful near-term options. Keep selected event picks varied by source, venue, date, audience, and event type; LeeScoop should not read like an RSS feed for Hertz Arena and Barbara B. Mann.

Size is not a quality requirement. A neighborhood walk, library workshop, or recurring market can lead when the local connection and practical details make it a stronger choice for readers. A large crowd or striking cover alone does not make an event the best homepage lead.

## Headline style
Headlines should be:
- factual
- specific
- punchy
- hook-forward

They should not be:
- flat
- bureaucratic
- sanitized into bland civic language

### Better headline patterns
- lead with the strongest real hook
- keep the local angle visible
- preserve source energy when truthful
- shorten only if the hook survives

## Images
### News
Default to source images from the original article/page.
- Prefer `og:image` or the main article image.
- Use obvious first-party publisher/CDN images when they clearly belong to the outlet.
- If a suitable source image is unavailable, blocked, or lacks usable attribution/access evidence, automatically use a relevant reviewed archived illustration or create a conceptual illustration through the verified `openai/gpt-image-2` OAuth route. No per-post permission is needed (standing owner instruction, November 10, 2026).
- Use neutral article notes such as “Illustration; not a photograph of the reported event.” Keep generation details in internal evidence only; archived artwork may be labeled as archived. Do not represent them as photographs of a real incident, invent identifiable victims/suspects, or reuse an unrelated incident photograph. The fallback resolves an image gap, never a factual/source gap.

### Events
Use coastal LeeScoop-style cover art only through verified Codex OAuth (openai/gpt-image-2); no API-key or ComfyUI fallback. Preserve existing covers. Incomplete covers block publishing.

## Quick reject test
If a pick feels like one of these, reject it unless the day is dead quiet:
- generic civic process update
- mild feature with no real stakes
- a repeat listing that adds no distinct outing or useful new information
- anything that reads like filler content

## Best way for Anthony to steer taste
Anthony can improve the system fastest by giving:
1. 3 headlines he loves
2. 3 headlines he thinks are boring
3. 3 outings he would make time for
4. 3 event examples that feel like filler

That is enough to keep tuning selection and rewrite behavior.
