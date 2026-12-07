import { useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Combobox } from '@base-ui/react/combobox'
import { Field } from '@base-ui/react/field'
import { ChevronDownIcon, SearchIcon } from '@/6-shared/ui/Icons'
import { searchQueries } from '@/zerro-core/search'
import type { SelectItem, SelectOption, SelectControlProps } from './Select'
import {
  useSelectField,
  flattenSelectItems as flatten,
  preventMouseUpSelection,
  selectPanelOutset as panelOutset,
} from './useSelectField'
import { FieldAddon, FieldSurface, fieldControlClass } from './Field'
import { ListPanel } from './ListPanel'
import { ListRow, ListRowHeader, ListRowSeparator } from './ListRow'
import { DrawerSurface } from './Drawer'
import { useBottomSheetLayout } from './useBottomSheetLayout'
import { useListPanelPositioning } from './useListPanelPositioning'

export type SelectSearchOptions<T extends string> = {
  label?: string
  placeholder?: string
  /** Defaults to the search input on desktop and the panel on narrow screens. */
  autoFocus?: boolean
  /** Query restored on each opening; changes while open do not replace typing. */
  initialQuery?: string
  /** Highlight matches while typing; Enter also accepts a sole initial result. */
  autoHighlight?: boolean
  /** Receives the full source. Return a filtered/ranked result; no second filter runs. */
  filter?: (
    items: readonly SelectItem<T>[],
    query: string,
    context: { expanded: boolean }
  ) => { items: readonly SelectItem<T>[]; hasMore?: boolean }
  showMoreLabel?: string
  /** Consumer-owned actions, outside the listbox, in the same scrollport. */
  actions?: ReactNode
  /** A separate, focusable action beside a top-level option. */
  renderOptionAction?: (item: SelectOption<T>) => ReactNode
}

/** Keep groups and boundaries only when they separate visible options. */
function visibleItems<T extends string>(
  items: readonly SelectItem<T>[],
  matches: (item: SelectOption<T>) => boolean
) {
  const result: SelectItem<T>[] = []
  let separator: SelectItem<T> | undefined
  for (const item of items) {
    if ('type' in item && item.type === 'separator') {
      separator = item
      continue
    }
    const next =
      'type' in item
        ? { ...item, items: item.items.filter(matches) }
        : matches(item)
          ? item
          : undefined
    if (!next || ('type' in next && !next.items.length)) continue
    if (separator && result.length) result.push(separator)
    result.push(next)
    separator = undefined
  }
  return result
}

export function SelectCombobox<T extends string>(
  props: SelectControlProps<T> & { search: SelectSearchOptions<T> | false }
) {
  const {
    search: searchConfig,
    items,
    value,
    label,
    name,
    id,
    form,
    disabled,
    readOnly,
    required,
    trigger,
  } = props
  const search = searchConfig || {}
  const {
    size,
    options,
    reserveStart,
    open,
    setOpen,
    changeValue,
    surface,
    fieldProps,
    triggerProps,
    displayValue,
    optionRow,
    emptyNotice,
    popupStyle,
  } = useSelectField(props)
  const narrow = useBottomSheetLayout()
  const autoFocus = Boolean(searchConfig) && (search.autoFocus ?? !narrow)
  const sheetId = useId()
  const listRef = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const [session, setSession] = useState({
    open,
    query: search.initialQuery ?? '',
    expanded: false,
  })
  if (session.open !== open)
    setSession({
      open,
      query: open ? (search.initialQuery ?? '') : '',
      expanded: false,
    })
  const { query, expanded } = session
  const labels = useMemo(
    () => new Map(options.map(option => [option.value, option.label])),
    [options]
  )
  const { contains } = Combobox.useFilter()
  const queries = searchQueries(query)
  const filtered = search.filter?.(items, query, { expanded })
  const matches = (item: SelectOption<T>) =>
    Boolean(search.filter) ||
    !query ||
    queries.some(
      text =>
        contains(item.label, text) ||
        item.keywords?.some(term => contains(term, text))
    )
  const visible = visibleItems(filtered?.items ?? items, matches)
  const shownOptions = flatten(visible)
  const hasMore = !expanded && Boolean(filtered?.hasMore)
  const positioning = useListPanelPositioning()
  const searchLabel = search.label ?? `Search ${label}`
  const rowActions = search.renderOptionAction
    ? visible.map(item => {
        if ('type' in item) return null
        const action = search.renderOptionAction?.(item)
        return action ? { key: item.value, action } : null
      })
    : []
  const hasRowActions = rowActions.some(Boolean)
  const option = (item: SelectOption<T>, hasAction = false) => (
    <Combobox.Item
      onMouseUp={preventMouseUpSelection}
      className={hasAction ? 'pe-12' : undefined}
      key={item.value}
      value={item.value}
      disabled={item.disabled}
      render={optionRow(item)}
    >
      {item.label}
    </Combobox.Item>
  )
  const panel = (
    <ListPanel
      preserveHeight={Boolean(query)}
      surface={narrow ? 'embedded' : 'popover'}
      ref={narrow ? popup : undefined}
      tabIndex={narrow ? -1 : undefined}
      style={narrow ? undefined : popupStyle}
      header={
        searchConfig && (
          <FieldSurface
            size={size}
            start={
              <FieldAddon kind="icon">
                <SearchIcon aria-hidden className="size-5" />
              </FieldAddon>
            }
          >
            <Combobox.Input
              ref={input}
              onKeyDown={event => {
                // IME owns these keys, including Enter used to confirm a
                // composition. Base UI must not select or close the list.
                if (event.nativeEvent.isComposing || event.keyCode === 229) {
                  event.preventBaseUIHandler()
                  return
                }
                // Base UI highlights while typing, not for a query
                // supplied on opening. Enter can still take its sole match.
                if (
                  search.autoHighlight &&
                  !props.multiple &&
                  event.key === 'Enter' &&
                  !event.defaultPrevented &&
                  !event.currentTarget.getAttribute('aria-activedescendant') &&
                  shownOptions.length === 1 &&
                  !shownOptions[0].disabled
                ) {
                  event.preventDefault()
                  event.preventBaseUIHandler()
                  changeValue(shownOptions[0].value)
                  setOpen(false)
                }
              }}
              aria-label={searchLabel}
              placeholder={search.placeholder ?? searchLabel}
              className={fieldControlClass}
            />
          </FieldSurface>
        )
      }
      empty={emptyNotice(shownOptions.length)}
      actions={
        <>
          {hasMore && (
            <ListRow
              render={<button type="button" />}
              size={size}
              start={<ChevronDownIcon aria-hidden className="size-5" />}
              reserveStart={reserveStart}
              className="hover:after:opacity-100 focus-visible:after:opacity-100"
              onClick={() => {
                setSession(current => ({
                  ...current,
                  expanded: true,
                }))
                input.current?.focus({ preventScroll: true })
              }}
            >
              {search.showMoreLabel ?? 'Show more'}
            </ListRow>
          )}
          {search.actions}
        </>
      }
    >
      <div className={hasRowActions ? 'grid' : 'contents'}>
        <Combobox.List
          ref={listRef}
          aria-label={label}
          className={
            hasRowActions ? 'col-start-1 grid grid-rows-subgrid' : undefined
          }
          style={
            hasRowActions
              ? { gridRow: `1 / span ${visible.length}` }
              : undefined
          }
        >
          {visible.map((item, index) => {
            if (!('type' in item))
              return option(item, Boolean(rowActions[index]))
            if (item.type === 'separator')
              return <ListRowSeparator key={item.id} />
            return (
              <Combobox.Group key={item.id}>
                <Combobox.GroupLabel render={<ListRowHeader size={size} />}>
                  {item.label}
                </Combobox.GroupLabel>
                {item.items.map(child => option(child))}
              </Combobox.Group>
            )
          })}
        </Combobox.List>
        {/* Share row tracks while keeping buttons outside the listbox and its keyboard handling. */}
        {rowActions.map(
          (row, index) =>
            row && (
              <div
                key={row.key}
                className="relative col-start-1 me-1 self-center justify-self-end"
                style={{ gridRow: index + 1 }}
              >
                {row.action}
              </div>
            )
        )}
      </div>
    </ListPanel>
  )
  // Keep Combobox registration, validation and keyboard behavior. Only its
  // pointer toggle needs adapting: inline mode treats its list as always open.
  const sheetTriggerProps: Combobox.Trigger.Props = narrow
    ? {
        'aria-controls': open ? sheetId : undefined,
        onMouseDown: event => event.preventBaseUIHandler(),
        onClick: event => {
          event.preventBaseUIHandler()
          setOpen(!open)
        },
      }
    : {}
  const triggerElement = trigger ? (
    <Combobox.Trigger {...triggerProps} {...sheetTriggerProps} />
  ) : (
    <Combobox.Trigger {...triggerProps} {...sheetTriggerProps}>
      {displayValue}
    </Combobox.Trigger>
  )
  // Place the picker in the field's current portal so releasing the opening press stays inside the adaptive drawer.
  const portalContainer =
    surface?.closest<HTMLElement>('[data-base-ui-portal]') ?? undefined
  return (
    <Field.Root {...fieldProps}>
      <Combobox.Root<T, boolean>
        loopFocus={false}
        modal={!narrow}
        inline={narrow}
        multiple={props.multiple}
        autoHighlight={search.autoHighlight}
        items={shownOptions.map(item => item.value)}
        filter={null}
        value={value}
        onValueChange={changeValue}
        itemToStringLabel={item =>
          shownOptions.find(option => option.value === item)?.label ??
          labels.get(item) ??
          item
        }
        inputValue={query}
        onInputValueChange={(next, details) => {
          // Selection must not replace a search query with the option label.
          if (details.reason !== 'input-change') {
            details.cancel()
            return
          }
          setSession(current => ({ ...current, query: next }))
        }}
        name={name}
        id={id}
        form={form}
        required={required}
        disabled={disabled}
        readOnly={readOnly}
        open={open}
        onOpenChange={setOpen}
      >
        {narrow ? (
          <DrawerSurface
            label={label}
            side="bottom"
            controller={{ open, setOpen }}
            id={sheetId}
            trigger={triggerElement}
            initialFocus={autoFocus ? input : searchConfig ? popup : listRef}
            contentScrolls
            className="h-auto max-h-[calc(100%-32px)]"
          >
            {panel}
          </DrawerSurface>
        ) : (
          <>
            {triggerElement}
            <Combobox.Portal container={portalContainer}>
              <Combobox.Backdrop className="fixed inset-0 z-popover" />
              <Combobox.Positioner
                {...positioning}
                anchor={trigger ? undefined : surface}
                alignOffset={-panelOutset}
                className="z-popover"
              >
                <Combobox.Popup
                  ref={popup}
                  aria-label={label}
                  initialFocus={autoFocus ? input : popup}
                  onFocus={event => {
                    // Base UI redirects popup focus into its input on non-touch opens.
                    // Keep the explicit no-autofocus mode on the dialog; Tab enters search.
                    if (!autoFocus && event.target === event.currentTarget)
                      event.preventBaseUIHandler()
                  }}
                  render={panel}
                />
              </Combobox.Positioner>
            </Combobox.Portal>
          </>
        )}
      </Combobox.Root>
    </Field.Root>
  )
}
