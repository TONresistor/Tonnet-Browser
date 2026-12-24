import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Trash2, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { WalletNftDnsInfo } from '@shared/ipc-contract/wallet'
import type { useWalletNftDns, DnsAction } from '../useWalletNftDns'

type RecordRow = WalletNftDnsInfo['records'][number]

type Kind = Extract<DnsAction, { op: 'set' }>['kind']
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
        <label className="flex w-fit cursor-pointer items-center gap-[7px] px-3.5 pt-0.5 text-xs text-muted-foreground hover:text-foreground has-disabled:cursor-not-allowed has-disabled:opacity-50">
          <span className="relative grid size-4 shrink-0 place-items-center">
            <input
              type="checkbox"
              className="peer size-full cursor-inherit appearance-none rounded-full border-[1.5px] border-muted-foreground checked:border-primary checked:bg-primary focus-visible:outline focus-visible:outline-offset-2 focus-visible:outline-muted-foreground motion-safe:transition-colors"
              checked={current === 'siteStorage'}
              disabled={disabled || !writable}
              onChange={(e) => {
                const selected = e.target.checked ? 'siteStorage' : 'adnl'
                setDraft(selected === kind ? null : { kind: selected, value: '' })
              }}
            />
            <Check
              aria-hidden="true"
              strokeWidth={3}
              className="pointer-events-none absolute size-3 scale-65 text-primary-foreground opacity-0 peer-checked:scale-100 peer-checked:opacity-100 motion-safe:transition-[scale,opacity]"
            />
          </span>
          {t('nftDns.hosting')}
        </label>
      )}
    </form>
  )
}

export function WalletNftDns({ dns }: { dns: ReturnType<typeof useWalletNftDns> }) {
  const { t } = useTranslation('wallet')
  const { info, loading, failed, editable, saving, status, submit } = dns

  const pill = (kind: RecordRow['kind'], record?: RecordRow) => (
    <RecordPill
      key={record?.key ?? kind}
      kind={kind}
      record={record}
      editable={Boolean(info?.editable)}
      disabled={!editable}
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
      {info?.kind === 'ton' && !info.claimable && (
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
              disabled={!editable}
              onClick={() => void submit({ op: 'renew', expectedDate: info.renewAt! })}
            >
              {t('nftDns.renew')}
            </Button>
          )}
        </div>
      )}
      <section className="min-w-0 space-y-2" aria-label={t('nftDns.title')} aria-busy={loading}>
        <h3 className="text-sm font-semibold text-heading">{t('nftDns.title')}</h3>
        {info?.kind === 'subdomain' && info.delegated !== true && (
          <p role="status" className="text-xs text-warning">
            {t(info.delegated === false ? 'nftDns.disconnected' : 'nftDns.delegationUnknown')}
          </p>
        )}
        {failed && (
          <div role="alert" className="text-xs text-destructive">
            {t('nftDns.failed')}
          </div>
        )}
        {info && (
          <>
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
            {feedback}
          </>
        )}
      </section>
    </>
  )
}
