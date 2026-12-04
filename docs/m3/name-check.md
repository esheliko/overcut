# Name check: "OverCut" (desk research)

Date: 2026-12-04. Not legal advice. A desk search by web search and public registry APIs, not a clearance search by a trademark attorney.

## Method and limits
- Web searches (US-only search tool) for the name with software, video, app store, company and registry terms; direct queries to the npm, crates.io, PyPI and GitHub APIs.
- NOT possible here: querying USPTO, EUIPO, WIPO Global Brand Database, UK IPO and the Israeli Patent Office registers directly (they are search forms, not reachable by this tool), and DNS/WHOIS (no DNS from this sandbox). Trademark and domain rows below are therefore "no hit in search results", which is weak evidence of absence.
- Still to do by the owner or an attorney: exact and phonetic searches in the five registers above, classes 9, 42 (and 41 if tutorials or content), plus WHOIS for the domains.

## Findings
| # | Finding | Source | Risk | Why |
|---|---|---|---|---|
| 1 | **Overcut**, Tel Aviv company (founded 2025, 11-50 staff, CEO Yuval Hazaz), "autonomous SDLC" AI agents for Git/Jira, enterprise SaaS. Site overcut.ai | https://linkedin.com/company/overcut, https://www.everydev.ai/tools/overcut, https://www.producthunt.com/products/overcut | **High** | Identical name, same class 9/42 software field, same home country as the owner, funded and growing. Different product (dev tooling, not video), which lowers confusion, but they can file or enforce first and "Overcut" is their main brand. |
| 2 | Same company holds the npm package `overcut` (CLI, MIT, v0.1.2, homepage overcut.ai) and the GitHub org `overcut-ai` | https://registry.npmjs.org/overcut, https://github.com/overcut-ai | **High** (for handles) | npm name `overcut` and the GitHub org are taken by them. |
| 3 | Trademark registers: no OVERCUT registration or application surfaced in USPTO/EUIPO/WIPO/UK IPO/Israel results (only unrelated CUTOVER, UK00004320960) | https://www.ipo.gov.uk/t-tmj/tm-journals/2026-007/UK00004320960.html | **Medium** (unverified) | Search tool cannot query the registers; finding 1 makes a filing by that company likely or imminent. Must be checked directly. |
| 4 | No video editor or app named Overcut on App Store or Google Play in results. Nearest: OviCut, VideoCut, Bitcut, CapCut | https://apps.apple.com/lk/app/id1558959815?l=en-gb | **Low** | OviCut is one letter pair away, but different spelling and owner. Crowded "-Cut" space means a weak, descriptive-leaning mark. |
| 5 | Name is also a dictionary word: "overcut" = cut excessively (timber), machining/CNC and craft-cutter term, motor-racing pit strategy | https://www.merriam-webster.com/dictionary/overcut, https://www.mimakieurope.com/core-technology/over-cut/ | **Low-Medium** | Weak/descriptive-ish for editing, so hard to protect strongly, and hard to own search results. No slang or offensive meaning found; "over" + "cut" reads as a cutting term in English, with no known bad meaning in other languages (not verified for Hebrew, Arabic, Chinese). |
| 6 | Domains: overcut.ai is the company's. overcut.app/.io/.org/.dev/getovercut.com: no site surfaced in search; availability not verifiable here | https://contra.com/p/bqYkQocZ-overcut-ai-workflow-automation-website | **Medium** | Unknown. Check WHOIS/registrar. The company may own several. |
| 7 | crates.io `overcut` and PyPI `overcut`: not found (404) | https://crates.io/api/v1/crates/overcut | **Low** | Free today. GitHub search lists 37 repos with "overcut" in the name, mostly the company's. |

## Overall risk: MEDIUM-HIGH
An active, funded company already trades as Overcut in software (class 9/42), in the owner's own country. Fields differ (AI dev agents vs video editing), so trademark confusion is arguable, but a free editor shares the "software" classes and the same channels (GitHub, npm, developer press), and search results, handles and app-store keywords would be contested.

## Options
1. **Keep the name.** Cheapest now. Risk: later demand letter or opposition, no npm/GitHub handles, weaker SEO. Only with an attorney's opinion and a registered-mark check first.
2. **Keep with a qualifier**, e.g. "OverCut Studio" or "OverCut Video", plus own logo. Reduces confusion and helps search, but does not remove the identical-name issue. Use handles like `overcut-video`. Still run the registry search.
3. **Rename** before the M3 beta (ADR 0012 says a rename is a one-hour change). Candidates, quickly checked on npm, crates.io and GitHub (no trademark search done, check all registers):
   - **Reelhaven**: npm free, crate free, 10 GitHub repos (none a video editor). Lowest collision found.
   - **Splicely**: npm free, crate free, 1 stale GitHub repo. Near "Splice" (Splice Video Editor S.R.L. holds US marks, https://trademarks.justia.com/owners/splice-video-editor-s-r-l-5049810): medium risk.
   - **Framewright**: npm taken, crate free, 45 GitHub repos (an AI filmmaking tool). Medium.
   - Rejected: **Clipforge** (npm taken, 2k GitHub repos, a 1.5k-star video tool), **Cutline** (npm taken, a free open-source video editor of that name on GitHub).

Recommendation: do not announce publicly yet. Run the five registry searches (about an hour) and a WHOIS check; if Overcut (overcut.ai) holds or files a mark in class 9/42, choose option 3.
