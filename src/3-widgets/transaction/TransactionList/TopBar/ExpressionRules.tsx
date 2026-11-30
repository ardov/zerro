import type { ReactNode } from 'react'
import { useAppSelector } from '@/store'
import { core } from '@/zerro-core/redux'
import {
  getClauseLabel,
  getEntityNames,
  type ClauseLabelContext,
} from './filterModel'

type Rule = core.transactions.TTransactionExpression

function group(label: string, items: ReactNode) {
  return (
    <div>
      <strong>{label}</strong>
      <ul className="m-0 list-disc pl-5">{items}</ul>
    </div>
  )
}

/** Show the full predicate, including names omitted from the compact chip. */
export function ExpressionRules({
  rule,
  labels,
}: {
  rule: Rule
  labels: ClauseLabelContext
}) {
  const transactions = useAppSelector(core.transactions.selectAll)
  const { t } = labels

  function rules(label: string, children: Rule[]) {
    return group(
      label,
      children.map((child, i) => <li key={i}>{render(child)}</li>)
    )
  }

  function render(rule: Rule): ReactNode {
    switch (rule.kind) {
      case 'all':
      case 'any':
        return rules(
          t(rule.kind === 'all' ? 'allRules' : 'anyRules'),
          rule.rules
        )
      case 'not':
        return rules(t('excludeRule'), [rule.rule])
      case 'spending':
        return (
          <>
            {rules(t('expenseRules'), [rule.expenses])}
            {rule.refunds && rules(t('refundRules'), [rule.refunds])}
          </>
        )
      case 'ids':
        return group(
          t('operationIds'),
          rule.ids.map((id, i) => {
            const tr = transactions[id]
            const name =
              tr &&
              ((tr.merchant && labels.merchants[tr.merchant]?.title) ||
                tr.payee ||
                tr.comment ||
                tr.tag?.map(tag => labels.tags[tag]?.name ?? tag).join(', ') ||
                id)
            return (
              <li key={i} title={id}>
                {tr ? `${tr.date} · ${name}` : id}
              </li>
            )
          })
        )
      case 'account':
      case 'debtor':
      case 'merchant':
      case 'tag':
        return `${t(rule.kind === 'tag' ? 'category' : rule.kind)} · ${getEntityNames(rule, labels).join(', ')}`
      case 'activity':
        return [
          getClauseLabel(rule, labels),
          t(rule.scope === 'tree' ? 'treeScope' : 'selfScope'),
          rule.month,
        ]
          .filter(Boolean)
          .join(' · ')
      default:
        return getClauseLabel(rule, labels)
    }
  }

  return <div className="max-w-sm p-3 text-body-sm">{render(rule)}</div>
}
