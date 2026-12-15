import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { WalletNftDnsInfo, WalletNftDnsRequest } from '@shared/ipc-contract/wallet'
import { walletClient } from '../client'

type RecordRow = WalletNftDnsInfo['records'][number]

type Action = WalletNftDnsRequest['action']
type Kind = Extract<Action, { op: 'set' }>['kind']
type Draft = { kind: Kind; key?: string; value: string; category?: string }
const fieldClass =
  'w-full min-w-0 rounded-lg border border-border-subtle bg-background px-2.5 py-2 text-sm text-foreground focus:ring-1 focus:ring-ring'
const advanced = (kind: RecordRow['kind']) => kind === 'resolver' || kind === 'text' || kind === 'unknown'

export function WalletNftDns({ address, onTransferred }: { address: string; onTransferred: () => void }) {
  const { t } = useTranslation('wallet')
  const [recipient, setRecipient] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState('')
  const [info, setInfo] = useState<WalletNftDnsInfo | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let current = true
    setLoading(true)
    setFailed(false)
    walletClient
      .nftDns(address)
      .then((result) => {
        if (current) setInfo(result)
      })
      .catch(() => {
        if (current) setFailed(true)
      })
      .finally(() => {
        if (current) setLoading(false)
      })
    return () => {
      current = false
    }
  }, [address, refresh])
  const editable = Boolean(info?.editable && !loading && !failed && !saving && status !== 'pending')
  const start = (next: Draft) => {
    setStatus('')
    setDraft(next)
  }
  const submit = async (action: Action) => {
    if (!info || !editable) return
    setSaving(true)
    setStatus('')
    try {
      const result = await walletClient.changeNftDns({
        address,
        session: info.session,
        revision: info.revision,
        action,
      })
      if (result === 'cancelled') return
      setStatus(result)
      setDraft(null)
      setRecipient(null)
      if (result === 'confirmed') {
        if (action.op === 'transfer') onTransferred()
        else setRefresh((v) => v + 1)
      }
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : ''
      setStatus(
        code === 'INVALID_DNS_RECORD'
          ? action.op === 'transfer'
            ? 'invalidRecipient'
            : 'invalid'
          : code === 'DNS_CHANGED'
            ? 'changed'
            : code === 'INSUFFICIENT_BALANCE'
              ? 'balance'
              : code === 'TRANSACTION_PENDING'
                ? 'pending'
                : 'error'
      )
    } finally {
      setSaving(false)
    }
  }
  const form = draft && (
    <form
      className="space-y-2 p-3"
      onSubmit={(e) => {
        e.preventDefault()
        void submit({ op: 'set', ...draft, value: draft.kind === 'text' ? draft.value : draft.value.trim() })
      }}
    >
      {draft.kind === 'adnl' || draft.kind === 'siteStorage' ? (
        <select
          className={fieldClass}
          aria-label={t('nftDns.site')}
          value={draft.kind}
          disabled={saving}
          onChange={(e) =>
            setDraft({ ...draft, kind: e.target.value === 'siteStorage' ? 'siteStorage' : 'adnl', value: '' })
          }
        >
          <option value="adnl">{t('nftDns.adnl')}</option>
          <option value="siteStorage">{t('nftDns.siteStorage')}</option>
        </select>
      ) : (
        <div className="text-xs font-semibold text-heading">{t('nftDns.' + draft.kind)}</div>
      )}
      {draft.kind === 'text' && !draft.key && (
        <input
          required
          disabled={saving}
          className={fieldClass}
          maxLength={126}
          placeholder={t('nftDns.category')}
          aria-label={t('nftDns.category')}
          value={draft.category ?? ''}
          onChange={(e) => setDraft({ ...draft, category: e.target.value })}
        />
      )}
      <textarea
        required
        rows={2}
        disabled={saving}
        spellCheck={false}
        autoCapitalize="off"
        className={fieldClass}
        maxLength={8192}
        aria-label={t('nftDns.' + draft.kind)}
        placeholder={t('nftDns.hints.' + draft.kind)}
        value={draft.value}
        onChange={(e) => setDraft({ ...draft, value: e.target.value })}
      />
      <div className="flex flex-wrap justify-end gap-1">
        {draft.key && (
          <Button
            className="mr-auto text-destructive"
            type="button"
            variant="ghost"
            size="sm"
            disabled={!editable}
            onClick={() => void submit({ op: 'delete', key: draft.key! })}
          >
            {t('common:buttons.delete')}
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={saving}
          onClick={() => {
            setDraft(null)
            setStatus('')
          }}
        >
          {t('common:buttons.cancel')}
        </Button>
        <Button type="submit" size="sm" disabled={!editable}>
          {t('common:buttons.save')}
        </Button>
      </div>
    </form>
  )
  const add = (kind: Kind) => {
    if (
      !info?.editable ||
      (kind !== 'text' && info.records.some((r) => r.kind === kind || (kind === 'adnl' && r.kind === 'siteStorage')))
    )
      return null
    return (
      <button
        type="button"
        className="w-full px-3 py-2 text-left text-xs text-primary hover:bg-surface-hover"
        disabled={!editable || !!draft || recipient !== null}
        onClick={() => start({ kind, value: '' })}
      >
        + {t('nftDns.' + (kind === 'adnl' ? 'site' : kind))}
      </button>
    )
  }
  const row = ({ key, kind, value }: RecordRow) => (
    <div key={key} className="min-w-0 px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-heading">{t('nftDns.' + kind)}</span>
        {info?.editable && kind !== 'unknown' && (
          <button
            type="button"
            className="py-1 text-xs text-primary"
            disabled={!editable || !!draft || recipient !== null}
            onClick={() => start({ kind, key, value })}
          >
            {t('common:buttons.edit')}
          </button>
        )}
      </div>
      {(kind === 'text' || kind === 'unknown') && (
        <div className="break-all font-mono text-xs text-muted-foreground">{key}</div>
      )}
      <div
        dir="auto"
        className="max-h-28 select-text overflow-auto whitespace-pre-wrap break-all font-mono text-xs text-foreground"
      >
        {value}
      </div>
      {draft?.key === key && form}
    </div>
  )
  return (
    <section className="min-w-0 space-y-2" aria-label={t('nftDns.title')}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-heading">{t('nftDns.title')}</h3>
        <button
          type="button"
          aria-label={t('nftDns.refresh')}
          disabled={loading || saving}
          onClick={() => {
            setRecipient(null)
            setDraft(null)
            setStatus('')
            setRefresh((v) => v + 1)
          }}
          className="rounded-full p-1.5 text-muted-foreground hover:bg-surface-hover"
        >
          <RefreshCw className={loading ? 'size-3.5 animate-spin' : 'size-3.5'} />
        </button>
      </div>
      {failed && (
        <div role="alert" className="text-xs text-destructive">
          {t('nftDns.failed')}
        </div>
      )}
      {info && (
        <>
          <div className="break-all text-xs text-muted-foreground">{info.name}</div>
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
                  disabled={!editable || !!draft || recipient !== null}
                  onClick={() => void submit({ op: 'renew', expectedDate: info.renewAt! })}
                >
                  {t('nftDns.renew')}
                </Button>
              )}
            </div>
          )}
          <div className="divide-y divide-border-subtle rounded-card border border-border-subtle bg-card">
            {info.records.filter((r) => !advanced(r.kind)).map(row)}
            {add('wallet')}
            {add('adnl')}
            {add('storageBag')}
            {add('messenger')}
            {draft && !draft.key && !advanced(draft.kind) && form}
            {info.records.length || info.editable ? null : (
              <div className="p-3 text-xs text-muted-foreground">{t('nftDns.empty')}</div>
            )}
          </div>
          {(info.editable || info.records.some((r) => advanced(r.kind))) && (
            <details className="rounded-card border border-border-subtle bg-card">
              <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-heading">
                {t('nftDns.advanced')}
              </summary>
              <div className="divide-y divide-border-subtle">
                {info.records.filter((r) => advanced(r.kind)).map(row)}
                {add('resolver')}
                {add('text')}
                {draft && !draft.key && advanced(draft.kind) && form}
              </div>
            </details>
          )}
          {info.editable &&
            (recipient === null ? (
              <Button
                type="button"
                variant="secondary"
                className="w-full"
                size="sm"
                disabled={!editable || !!draft}
                onClick={() => {
                  setStatus('')
                  setRecipient('')
                }}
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
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={saving}
                    onClick={() => {
                      setRecipient(null)
                      setStatus('')
                    }}
                  >
                    {t('common:buttons.cancel')}
                  </Button>
                  <Button type="submit" size="sm" disabled={!editable || !recipient.trim()}>
                    {t('nftDns.transfer')}
                  </Button>
                </div>
              </form>
            ))}
          {(saving || status) && (
            <div role="status" className="text-xs text-muted-foreground">
              {t('nftDns.' + (saving ? 'saving' : status))}
            </div>
          )}
        </>
      )}
    </section>
  )
}
