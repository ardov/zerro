# Browser agent tools

Open Zerro and sign in or select **Demo**. Once the local replica is ready, compatible assistants can discover the tools in the open tab through WebMCP. A client with page scripting can use the same tools through the page object.

```js
const api = window.zerroAgent
const tools = api.listTools()
const accounts = api.callTool('get_accounts', { limit: 10 })
```

The tools see what the open tab shows. While the person views an earlier point in History, reads return that point and edits are refused until they return to the current state.

Tool descriptions, fields and error messages use English in every UI language. Preserve account names, categories and notes as supplied.

Discovery returns the name, effect, description and JSON Schema of each tool. A call returns `ok`, `status`, `result` and `warnings` on success. On failure, read `error.code`, `error.message` and `error.retry`. Before writing with an ambiguous name, ask the person which candidate they mean. Use the ID they identify from `error.details.candidates`. Payment account names that differ only by letter case or surrounding whitespace also require a choice. Follow `nextOffset` until it is null. Acquire the page object again after signing in again or changing accounts.

| Tool                          | Effect    | Use it to                                                         |
| ----------------------------- | --------- | ----------------------------------------------------------------- |
| `get_accounts`                | read-only | Read balances and choose an account                               |
| `get_budget_month`            | read-only | Start budget planning with month totals and envelopes             |
| `get_budget_months`           | read-only | Compare month totals over a range                                 |
| `get_envelope`                | read-only | Explain one envelope and find its transactions                    |
| `get_budget_goals`            | read-only | Read goals and what remains to assign                             |
| `get_debtors`                 | read-only | Read balances by person                                           |
| `get_budget_guide`            | read-only | Learn how Zerro calculates budgets                                |
| `preview_budget_assignments`  | read-only | Compare allocations without writing                               |
| `stage_budget_assignments`    | staged    | Apply an agreed allocation                                        |
| `find_transaction_entities`   | read-only | Find category and merchant IDs                                    |
| `search_transactions`         | read-only | Find operations and totals over all matches                       |
| `report_transaction_activity` | read-only | Group matches by category, place, account or currency             |
| `open_transaction_list`       | displayed | Show the matches to the person                                    |
| `create_transaction`          | staged    | Record an expense, income, transfer, loan or borrowing            |
| `edit_transactions`           | staged    | Change categories, merchant, comment or New state of transactions |
| `edit_account`                | staged    | Change settings of an existing account                            |
| `create_category`             | staged    | Create a spending category and its envelope                       |
| `create_merchant`             | staged    | Create a named counterparty                                       |
| `edit_envelope`               | staged    | Edit an envelope and its category settings                        |
| `set_budget_goal`             | staged    | Create, change or stop an envelope goal from a month              |
| `undo_agent_change`           | undone    | Undo one identified pending change from this session              |

Each input schema describes field meanings and defaults. For example, `create_transaction` takes a positive amount in the account currency. For a transfer between currencies, supply both the amount sent and the amount received. Every create requires a fresh `requestId` (UUID). It becomes the transaction ID. If delivery is uncertain, first search by the same ID, including deleted rows where appropriate. A repeated ID still in the replica returns already_exists and never changes the row. After undo or purge, verify intent before creating again. Agent-created transactions start with `viewed: false` and appear in the **New** filter. Pass `viewed: true` when the transaction has already been reviewed.

`edit_transactions` applies the same `categories`, `merchant`, `comment` and `viewed` values to one or more IDs as one undoable change. Set `viewed: false` to mark a transaction **New** again. A category can be named by ID, by title or by the tag envelope ID a budget read returns.

The open tab shows what the assistant does. One neutral robot follows a series of reads. A neutral robot marks list navigation, a blue robot marks a staged financial change, and an unsuccessful call shows its reason.

## Show the operations behind an answer

Each top-level filter kind appears at most once and all clauses must match. For operations on either of two accounts, use one clause such as `{ kind: "account", ids: ["card", "cash"] }`. Use an expression with `any` for alternatives across different conditions.

Find the trip category with `find_transaction_entities`. Use `search_transactions` to verify extra purchases and refunds. Build a spending rule from that evidence. The expense side can include any of several rules. The refund side accepts the identified incoming operations. The expression title names its filter chip.

```js
const query = {
  clauses: [
    {
      kind: 'expression',
      title: 'Poland trip',
      rule: {
        kind: 'spending',
        expenses: {
          kind: 'any',
          rules: [
            { kind: 'tag', ids: [tripCategoryId] },
            { kind: 'ids', ids: [prepaidHotelId] },
          ],
        },
        refunds: { kind: 'ids', ids: [confirmedRefundId] },
      },
    },
  ],
}
const found = api.callTool('search_transactions', {
  query,
  currency: 'EUR',
  limit: 10,
})
if (found.ok) {
  api.callTool('open_transaction_list', {
    query: found.result.queryRef,
    currency: 'EUR',
    title: 'Trip to Poland',
  })
}
```

`totals.netSpending` covers every matching operation. Each purchase counts once. If an exchange rate is missing, the totals are null and `conversionGaps` names the missing rates. Use the totals returned by the display call if the replica changed. Search and report results include a queryRef valid for the 16 most recent lists in this session. Pass it as query to open the same filter and currency. The full query remains available for editing. The list opens over the current screen. The person can inspect the compound filter, remove its chip or narrow the list with ordinary chips.

To exclude a purchase, combine the original rule and a `not` rule for that transaction ID inside an `all` group. Pass the revised query to search, report or open.

## Explain and edit a budget

Start with `get_budget_month`. Read `get_envelope` for own and whole-tree amounts. Its transaction queries lead to the supporting operations. Read `get_budget_guide` for the app's budgeting rules and worked examples.

Use `preview_budget_assignments` to compare alternatives. To apply the chosen allocation, pass the same assignments and the returned `planToken` to `stage_budget_assignments`. A `stale` error means the figures changed since the preview: show the new figures and preview again.

A successful financial edit stages one local command. History marks the agent as its origin. The person can undo it or send it through the usual controls. Reading and opening lists leave the Outbox untouched.

## Edit settings and goals

Read `get_accounts` with `includeSettings: true` before editing a named account. Monetary settings use the account currency. Changing the currency reinterprets existing numeric amounts. Confirm that consequence with the person and supply both currency codes. The available controls depend on the account type.

Find categories and counterparties through `find_transaction_entities`. A new category takes a fresh UUID as its `requestId`. Reuse it if the reply is lost. For existing entries with an `envelopeId`, read `get_envelope.settings` for current values, appearance controls and eligible currencies. Use `edit_envelope` for a category's name, appearance, income/expense flags and archive scope. The name of a merchant-backed debt envelope also names the counterparty. Free-text payees and the uncategorised envelope have fixed names. Deficit carryover is read-only.

`set_budget_goal` applies from the selected budget month. For example, `{envelope: "Travel", month: "next", goal: {type: "incomePercent", percent: 15}}` saves 15% of income. Reads and write receipts return `percent: 15` for that goal. Money goals use `amount` in the envelope currency. To change only the deadline of an existing balance target, pass `goal: {deadlineMonth: "2027-08"}`. Use `goal: null` to stop it. Assigned money is edited separately through the budget preview.

Every successful staged edit returns an `undoToken` at the top level. To undo that edit, pass its token to `undo_agent_change`. Undo succeeds only while the matching command is the latest unsent command, in the same live session, with sync idle. On `stale`, inspect History. Repeating an undo never consumes the preceding command.
