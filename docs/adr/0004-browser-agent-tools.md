# Run agent tools over the replica the person sees

The page object and WebMCP expose one registry from the optional `src/1-app/mcp/` module. Each tool defines one input schema, effect and domain operation. A call reads the Redux store through the app's Core selectors, so the agent sees the History point the person sees and shares the memoized projections the screen already computed. It stages a command through the guarded executor the UI uses, which refuses edits while an earlier History point is shown or the replica is recovering. The command label records the agent origin for History. Signing in again or changing the replica closes both transports, including references a page script kept.

The module owns the tool contracts, browser transports, activity notifications and guide. Tool descriptions, schemas and error messages use English in every UI language. Names and notes retain the text entered by the person. The tab translates activity notifications for its reader.

The app lazy-loads the module through the Vite adapter in `tools/browserMcp.ts`. Set `ZERRO_MCP=0` when starting Vite or building the app to omit the integration, its discovery link and its offline guide. Removing the module directory has the same effect. The app keeps its transaction filters, summary and History records independently. Tool tests run against a real store.

Core owns the transaction query types and matcher. The MCP module validates external input against its Zod schema and resolves names to IDs before calling Core. A search returns its resolved query and totals over all matches. Opening the results shows that query in a new list over the current screen. The list and the agent use the same matcher, summary context and summary, including net spending and grouping, so a search page boundary cannot change the displayed cost of a trip. Native chips own independently editable predicates. One inspectable chip owns the compound predicate.

A budget preview returns a plan token, a fingerprint of the figures it showed. It values the proposed plan on a draft replica with its own projection graph, so a preview never displaces what the screen computed. Staging recomputes the plan and applies it only when the token still matches. Preview and staging stay separate tools so that clients can treat previews as read-only.

Settings tools expose the controls available for each entity in the app. A successful write returns a session-local token bound to the exact Outbox command. Agent undo uses the same local undo stack as History and verifies the token at its head, the live view and the sync state before acting.

Open screens record the replica they belong to. A screen recorded for another replica is hidden and cleared once the current replica is known, so a restored list never shows another account's query or title.

[Agent guide](../../src/1-app/mcp/agent-guide.md) · [List and Details instances](0003-list-details-screen-instances.md)
