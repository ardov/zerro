import { Bot } from 'lucide-react'
import { i18n } from '@/6-shared/localization'
import { toast } from '@/6-shared/ui/kit/Toast'
import type { AgentRegistry } from '../tools'
import { en } from './messages'

type ToolReply = ReturnType<AgentRegistry['callTool']>
const t = i18n.getFixedT(null, 'agentActivity')
const { actions, unsuccessful } = en

function activityTitle(name: string, reply?: ToolReply) {
  if (!Object.hasOwn(actions, name)) return t('other')
  if (reply && !reply.ok && Object.hasOwn(unsuccessful, name))
    return t(`unsuccessful.${name as keyof typeof unsuccessful}`)
  const count = reply?.ok && (reply.result as { count?: unknown }).count
  if (name === 'edit_transactions' && typeof count === 'number')
    return t('changedTransactions', { count })
  return t(`actions.${name as keyof typeof actions}`)
}

// Reads come in bursts. Reusing the id retitles the toast while it is shown
// and restarts its timer; once it has gone, the next read shows a new one.
const readingToast = 'agent-reading'

/** Show the action in the tab's language. Tool arguments and results can
 * contain financial data, so only the action and an error code are shown. */
export function notifyAgentCall(name: string, reply?: ToolReply) {
  const title = activityTitle(name, reply)
  if (reply && !reply.ok) {
    toast.add({
      title,
      description: t(`errors.${reply.error.code}`),
      type: 'neutral',
      data: { icon: Bot },
    })
    return
  }
  if (!reply || reply.status === 'read-only') {
    toast.add({ id: readingToast, title, type: 'neutral', data: { icon: Bot } })
    return
  }
  toast.add({
    title,
    type:
      reply.status === 'staged' || reply.status === 'undone'
        ? 'info'
        : 'neutral',
    data: { icon: Bot },
  })
}
