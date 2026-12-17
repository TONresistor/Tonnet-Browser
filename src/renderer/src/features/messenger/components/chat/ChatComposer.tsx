import { useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { SendIcon } from './SendIcon'

interface ComposerProps {
  value: string
  onChange: (text: string) => void
  onSend: () => void
  placeholder: string
  disabled: boolean
  busy?: boolean
}
export function ChatComposer({ value, onChange, onSend, placeholder, disabled, busy }: ComposerProps) {
  const { t } = useTranslation('common', { keyPrefix: 'chatUI' })
  const field = useRef<HTMLTextAreaElement>(null)
  const canSend = !disabled && !busy && Boolean(value.trim())
  useLayoutEffect(() => {
    const node = field.current
    if (!node) return
    const resize = () => {
      node.style.height = '32px'
      node.style.height = Math.min(node.scrollHeight || 32, 112) + 'px'
    }
    resize()
    if (typeof ResizeObserver === 'undefined') return
    let width = node.clientWidth
    const observer = new ResizeObserver(() => {
      if (width !== node.clientWidth) {
        width = node.clientWidth
        resize()
      }
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [value])
  return (
    <div className="messenger-composer m-3 mt-0 flex shrink-0 items-end gap-2 rounded-[23px] border border-border-subtle bg-elevation-1 px-3 py-1.5 shadow-panel">
      <textarea
        rows={1}
        ref={field}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            if (canSend) onSend()
          }
        }}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={t('message')}
        className="h-8 max-h-28 min-w-0 flex-1 resize-none bg-transparent p-1.5 text-sm leading-5 text-foreground outline-none placeholder:text-muted-foreground disabled:opacity-50"
      />
      <button
        type="button"
        disabled={!canSend}
        onClick={onSend}
        aria-label={t('send')}
        className="grid size-8 shrink-0 place-items-center rounded-full bg-primary text-identity-foreground hover:bg-primary/90 disabled:opacity-40"
      >
        <SendIcon className="size-5" />
      </button>
    </div>
  )
}
