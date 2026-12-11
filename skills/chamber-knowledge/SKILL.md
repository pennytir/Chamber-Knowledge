---
name: chamber-knowledge
description: Maintain the user's personal knowledge store (opencode-personal-knowledge MCP) from chat — find, store, update, prune, and categorize entries. Use when the user says remember/save/store this, what do I know about/find/search my knowledge, update/fix that entry, clean up/prune/dedupe my knowledge, or asks a question the store may already answer (search before answering).
---

# Chamber Knowledge

One store, four verbs: **find**, **store**, **update**, **prune**. Every
branch ends by verifying with a read, never by trusting the write result.

## Rules file (categories)

Read `$OPENCODE_PK_DATA_DIR/chamber-knowledge-rules.json` if it exists
(default `~/.local/share/opencode-personal-knowledge/chamber-knowledge-rules.json`).
It holds `categories: [{name, rule}]` set by the user in the Chamber
Knowledge panel. A matching category is stored as tag `cat:<name>`.
No rules file means no categories — never invent categories.

## Find (RAG)

1. `search_knowledge` with the user's words (limit 5) for meaning matches.
2. `search_knowledge_text` for exact names, IDs, error strings.
3. Answer from the hits; cite title and ID. Say so when nothing matches —
   never answer from memory and pretend it came from the store.

Done when: every factual claim traces to a returned entry, or the miss is
stated plainly.

## Store

1. Draft one entry per topic: short title, self-contained content (the
   facts, not "see above"), source URL if any, tags.
2. Before writing, `search_knowledge` the title. If an entry already covers
   it, update that entry instead of duplicating (see Update).
3. Apply rules-file categories as `cat:<name>` tags when a rule matches.
4. `store_knowledge`, then `get_knowledge` the returned ID to confirm.

Done when: re-read entry shows the intended title, content, and tags.

## Update

1. `get_knowledge` the ID first — never patch text you have not read.
2. Send only changed fields to `update_knowledge` (`tags` replaces all,
   so merge old tags with new ones).
3. `get_knowledge` again to verify.

Done when: re-read shows every intended change and no lost tags/content.

## Prune

1. Candidates come from evidence, never vibes: `list_knowledge` pages,
   `get_knowledge_stats` (totals, top tags), and duplicate hunting —
   search each suspect title, compare content.
2. Present the candidate list (ID, title, why) and get the user's pick
   before deleting. Skip the confirmation only when the user already said
   "delete/prune it" about those exact entries.
3. `delete_knowledge` per confirmed ID, then `get_knowledge_stats`.

Done when: stats total dropped by exactly the confirmed count.

## Sessions (optional)

`start_logging_session` + `log_message` only when the user asks to record
a conversation. Search them later with `search_all_sessions`.
`end_session` with a one-line summary closes the log.
