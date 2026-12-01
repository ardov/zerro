import {
  AccountIcon,
  CategoryIcon,
  PlaceIcon,
  PersonIcon,
  SyncAltIcon,
  AccountBalanceWalletIcon,
  CalendarIcon,
  HistoryIcon,
  AutoAwesomeIcon,
  DeleteIcon,
  ReceiptIcon,
} from '@/6-shared/ui/Icons'
import type { AddableFilterKind } from './filterModel'

const icons = {
  account: AccountIcon,
  tag: CategoryIcon,
  merchant: PlaceIcon,
  debtor: PersonIcon,
  type: SyncAltIcon,
  amount: AccountBalanceWalletIcon,
  date: CalendarIcon,
  changed: HistoryIcon,
  viewed: AutoAwesomeIcon,
  deleted: DeleteIcon,
  receipt: ReceiptIcon,
} satisfies Record<AddableFilterKind, typeof CalendarIcon>

export function FilterIcon({ kind }: { kind: AddableFilterKind }) {
  const Icon = icons[kind]
  return <Icon />
}
