import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Trash2, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { WalletNftDnsInfo } from '@shared/ipc-contract/wallet'
import { useWalletNftDns, type DnsAction } from '../useWalletNftDns'

type RecordRow = WalletNftDnsInfo['records'][number]

type Kind = Extract<DnsAction, { op: 'set' }>['kind']
const fieldClass =
  'w-full min-w-0 rounded-lg border border-border-subtle bg-background px-2.5 py-2 text-sm text-foreground focus:ring-1 focus:ring-ring'

const pillClass =
  'flex h-9 min-w-0 items-center gap-2 rounded-full border border-border-subtle bg-muted pl-3.5 pr-1 focus-within:border-ring focus-within:ring-1 focus-within:ring-ring'
const inputClass =
  'min-w-0 flex-1 bg-transparent text-[13px] leading-5 text-foreground outline-none placeholder:text-muted-foreground'

interface RecordPillProps {
  record?: RecordRow
  kind: RecordRow['kind']
  editable: boolean
  disabled: boolean
  submit: (action: DnsAction) => Promise<boolean>
}

function RecordPill({ record, kind, editable, disabled, submit }: RecordPillProps) {
  const { t } = useTranslation('wallet')
  const id = useId()
  const [draft, setDraft] = useState<{ kind: RecordRow['kind']; value: string; category?: string } | null>(null)
  const current = draft?.kind ?? kind
  const value = draft?.value ?? record?.value ?? ''
  const site = kind === 'adnl' || kind === 'siteStorage'
  const custom = kind === 'text' && !record
  const writable = editable && kind !== 'unknown'
  const label = t('nftDns.' + (site ? 'site' : kind))
  const category = draft?.category?.trim()
  const next = kind === 'text' ? value : value.trim()
  const changed = current !== kind || next !== (record?.value ?? '') || Boolean(category)
  const canSave = writable && !disabled && changed && next.length > 0 && (!custom || Boolean(category))
  const change = (value: string) => setDraft({ kind: current, value, category: draft?.category })
  const save = async () => {
    if (!canSave || current === 'unknown') return
    const ok = await submit({
      op: 'set',
      kind: current,
      value: next,
      ...(record && { key: record.key }),
      ...(custom && { category }),
    })
    if (ok) setDraft(null)
  }
  const field = {
    id,
    value,
    readOnly: !writable || disabled,
    autoComplete: 'off',
    spellCheck: false,
    autoCapitalize: 'off',
    placeholder: kind === 'unknown' ? undefined : t('nftDns.hints.' + current),
    title: value || undefined,
    className: inputClass,
  }
  return (
    <form
      className="min-w-0 space-y-1"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <div className="flex h-5 items-center gap-2 px-3.5 text-xs">
        <label htmlFor={id} className="shrink-0 font-medium text-heading">
          {label}
        </label>
        {record && (kind === 'text' || kind === 'unknown') && (
          <span className="min-w-0 truncate select-text font-mono text-[11px] text-muted-foreground" title={record.key}>
            {record.key}
          </span>
        )}
        {writable && (changed || record) && (
          <button
            type="button"
            disabled={disabled}
            className="ml-auto grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-surface-hover hover:text-foreground"
            aria-label={t(changed ? 'nftDns.revert' : 'nftDns.remove', { record: label })}
            title={t(changed ? 'nftDns.revert' : 'nftDns.remove', { record: label })}
            onClick={() => {
              if (changed) setDraft(null)
              else if (record) void submit({ op: 'delete', key: record.key })
            }}
          >
            {changed ? <Undo2 className="size-3.5" /> : <Trash2 className="size-3.5 hover:text-destructive" />}
          </button>
        )}
      </div>
      <div className={pillClass}>
        {custom && (
          <input
            aria-label={t('nftDns.category')}
            placeholder={t('nftDns.category')}
            className="w-1/3 min-w-0 border-r border-border bg-transparent pr-2 text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
            autoComplete="off"
            spellCheck={false}
            maxLength={126}
            disabled={disabled}
            value={draft?.category ?? ''}
            onChange={(e) => setDraft({ kind, value, category: e.target.value })}
          />
        )}
        {kind === 'text' ? (
          <textarea
            {...field}
            rows={1}
            className={inputClass + ' resize-none'}
            maxLength={8192}
            onChange={(e) => change(e.target.value)}
          />
        ) : (
          <input {...field} maxLength={126} onChange={(e) => change(e.target.value)} />
        )}
        {writable && (
          <button
            type="submit"
            disabled={!canSave}
            className="h-full shrink-0 rounded-full px-2.5 text-xs font-semibold text-primary hover:enabled:bg-surface-hover disabled:text-muted-foreground"
          >
            {t('common:buttons.save')}
          </button>
        )}
      </div>
      {site && (
        <label className="flex w-fit cursor-pointer items-center gap-1.5 px-3.5 pt-0.5 text-xs text-muted-foreground">
          <input
            type="checkbox"
            className="size-3.5 rounded accent-primary"
            checked={current === 'siteStorage'}
            disabled={disabled || !writable}
            onChange={(e) => {
              const selected = e.target.checked ? 'siteStorage' : 'adnl'
              setDraft(selected === kind ? null : { kind: selected, value: '' })
            }}
          />
          {t('nftDns.hosting')}
        </label>
      )}
    </form>
  )
}

export function WalletNftDns({
  address,
  onTransferred,
  children,
}: {
  address: string
  onTransferred: () => void
  children: ReactNode
}) {
  const { t } = useTranslation('wallet')
  const { info, loading, failed, editable, saving, status, submit, recipient, setRecipient, toggleTransfer } =
    useWalletNftDns(address, onTransferred)

  const pill = (kind: RecordRow['kind'], record?: RecordRow) => (
    <RecordPill
      key={record?.key ?? kind}
      kind={kind}
      record={record}
      editable={Boolean(info?.editable)}
      disabled={!editable || recipient !== null}
      submit={submit}
    />
  )
  const standard = (kind: Kind) => {
    const record = info?.records.find((row) => row.kind === kind || (kind === 'adnl' && row.kind === 'siteStorage'))
    if (!record && !info?.editable) return null
    return pill(record?.kind ?? kind, record)
  }
  const feedback = (saving || status) && (
    <div role="status" className="text-xs text-muted-foreground">
      {t('nftDns.' + (saving ? 'saving' : status))}
    </div>
  )
  return (
    <>
      {info?.editable &&
        (recipient === null ? (
          <Button
            type="button"
            variant="secondary"
            className="w-full"
            size="sm"
            disabled={!editable}
            onClick={() => toggleTransfer(true)}
          >
            {t('nftDns.transfer')}
          </Button>
        ) : (
          <form
            className="space-y-2 rounded-card border border-border-subtle bg-card p-3"
            onSubmit={(e) => {
              e.preventDefault()
              void submit({ op: 'transfer', recipient: recipient.trim() })
            }}
          >
            <label className="text-xs text-heading">
              {t('nftDns.destination')}
              <input
                type="text"
                autoComplete="off"
                spellCheck={false}
                required
                className={fieldClass}
                value={recipient}
                maxLength={80}
                disabled={saving}
                onChange={(e) => setRecipient(e.target.value)}
              />
            </label>
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => toggleTransfer(false)}>
                {t('common:buttons.cancel')}
              </Button>
              <Button type="submit" size="sm" disabled={!editable || !recipient.trim()}>
                {t('nftDns.transfer')}
              </Button>
            </div>
          </form>
        ))}
      {recipient !== null && feedback}
      {children}
      <section className="min-w-0 space-y-2" aria-label={t('nftDns.title')} aria-busy={loading}>
        <h3 className="text-sm font-semibold text-heading">{t('nftDns.title')}</h3>
        {failed && (
          <div role="alert" className="text-xs text-destructive">
            {t('nftDns.failed')}
          </div>
        )}
        {info && (
          <>
            {info.kind === 'ton' && (
              <div className="flex items-center justify-between gap-2 rounded-card border border-border-subtle bg-card px-3 py-2">
                <div className="text-xs">
                  <div className="text-muted-foreground">{t('nftDns.renewBy')}</div>
                  <strong className="text-heading">
                    {info.renewAt ? new Date(info.renewAt * 1000).toLocaleDateString() : t('nftDns.unavailable')}
                  </strong>
                  {info.renewAt && info.renewAt * 1000 - Date.now() <= 30 * 86400000 && (
                    <div className="text-destructive">{t('nftDns.due')}</div>
                  )}
                </div>
                {info.editable && info.renewAt && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={!editable || recipient !== null}
                    onClick={() => void submit({ op: 'renew', expectedDate: info.renewAt! })}
                  >
                    {t('nftDns.renew')}
                  </Button>
                )}
              </div>
            )}
            <div className="space-y-2.5 py-1">
              {standard('wallet')}
              {standard('adnl')}
              {standard('storageBag')}
              {standard('resolver')}
              {standard('messenger')}
              {info.records.filter((r) => r.kind === 'text' || r.kind === 'unknown').map((r) => pill(r.kind, r))}
              {info.editable && pill('text')}
              {!info.records.length && !info.editable && (
                <div className="px-3 text-xs text-muted-foreground">{t('nftDns.empty')}</div>
              )}
            </div>
            {recipient === null && feedback}
          </>
        )}
      </section>
    </>
  )
}
