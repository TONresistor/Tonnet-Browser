/** Isolated Electron fixture: real tab lifecycle/preload, local proxy, disposable profile. */
import { app, BrowserWindow, net, protocol, safeStorage, type WebContents, type WebContentsView } from 'electron'
import { mkdirSync } from 'node:fs'
import { access, mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'

const visible = process.env.TONNET_RUNTIME_VISIBLE === '1' && !process.env.CI
const profile = process.env.TONNET_RUNTIME_PROFILE
const report = (message: string): void => {
  process.stdout.write(`${message}\n`)
}
if (!profile) throw new Error('Runtime checks require a disposable profile')
mkdirSync(join(profile, 'logs'), { recursive: true })
if (process.platform === 'darwin') app.commandLine.appendSwitch('use-mock-keychain')
if (process.platform === 'linux') app.commandLine.appendSwitch('password-store', 'gnome-libsecret')
app.setName('Tonnet Runtime Check')
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.setPath('logs', join(profile, 'logs'))
app.commandLine.appendSwitch('webrtc-ip-handling-policy', 'disable_non_proxied_udp')
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1')

const firstScript = `window.firstScript = { timezone: new Date().getTimezoneOffset(),
  cores: navigator.hardwareConcurrency, platform: navigator.platform,
  node: typeof require, privileged: typeof window.electron,
  intlStatic: typeof Intl.DateTimeFormat.supportedLocalesOf }`
const html = (path: string) => `<!doctype html><title>${path}</title><script src="/probe.js"></script>
  <body><h1>${path}</h1><canvas id="canvas" width="2" height="2"></canvas></body>`

async function until(check: () => boolean | Promise<boolean>, label: string): Promise<void> {
  const deadline = Date.now() + 8_000
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`Timed out: ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

async function deadline<T>(label: string, promise: Promise<T>): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error(`Timed out: ${label}`)), 8_000)
      }),
    ])
  } finally {
    clearTimeout(timeout)
  }
}

process.on('uncaughtException', (error) => {
  console.error(error)
  app.exit(1)
})
process.on('unhandledRejection', (error) => {
  console.error(error)
  app.exit(1)
})

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true } }])

void app
  .whenReady()
  .then(async () => {
    if (process.platform === 'linux') {
      assert.equal(safeStorage.getSelectedStorageBackend(), 'gnome_libsecret', 'Runtime smoke requires GNOME Keyring')
      assert.equal(safeStorage.isEncryptionAvailable(), true, 'Runtime smoke requires an unlocked keyring')
    }
    const { WalletManager } = await import('../../../wallet/manager')
    const { WalletContractV5R1 } = await import('@ton/ton')
    let walletAddress = ''
    let broadcasts = 0
    const walletProvider = {
      getBalance: async () => '100000000000',
      getAccountInformation: async () => ({ balance: '100000000000', status: 'active' as const }),
      getWalletSnapshot: async (address = walletAddress) => ({
        emulation_context: 'runtime-context',
        address,
        balance: '100000000000',
        status: 'uninit' as const,
        seqno: 0,
        last_tx_lt: '0',
        last_tx_hash: '',
        block_time: Math.floor(Date.now() / 1000),
        block: {
          workchain: 0,
          shard: '8000000000000000',
          seqno: 1,
          root_hash: '00'.repeat(32),
          file_hash: '00'.repeat(32),
        },
        masterchain: {
          workchain: -1,
          shard: '8000000000000000',
          seqno: 1,
          root_hash: '00'.repeat(32),
          file_hash: '00'.repeat(32),
        },
      }),
      emulateTransaction: async (address: string) => ({
        accepted: true,
        success: true,
        exit_code: 0,
        total_fees: '100',
        wallet_snapshot: await walletProvider.getWalletSnapshot(address),
      }),
      broadcast: async () => {
        throw new Error('The main wallet must submit through sendAndWatch')
      },
      getRawTransactions: async () => [],
      getTransactions: async () => [],
      subscribeAccountState: () => () => {},
      subscribeTransactions: () => () => {},
      getSeqno: async () => 0,
      runMethod: async () => [],
      resolveDomain: async () => {
        throw new Error('No external DNS in runtime test')
      },
      sendAndWatch: async () => {
        broadcasts++
        return 'runtime-confirmation-hint'
      },
    }
    const walletBridge = { getBridge: () => walletProvider, onBridgeChanged: () => () => {} }
    const wallet = new WalletManager(undefined, walletBridge)
    const disconnected = async () => {}
    const initial = await wallet.beginWalletCreation('runtime-wallet-password', false)
    assert.equal(wallet.getState().isCreated, false)
    assert.equal(wallet.snapshot().accounts.profiles.length, 0)
    await assert.rejects(access(join(profile, 'wallet-key.dat')), { code: 'ENOENT' })
    await wallet.cancelWalletCreation(initial.creationId)
    initial.mnemonic.fill('')
    await assert.rejects(wallet.challengeWalletCreation(initial.creationId, 'runtime-wallet-password'), /expired/)

    const first = await wallet.beginWalletCreation('runtime-wallet-password', false)
    const challenge = await wallet.challengeWalletCreation(first.creationId, 'runtime-wallet-password')
    assert.equal(wallet.snapshot().accounts.profiles.length, 0)
    const created = await wallet.completeWalletCreation(
      first.creationId,
      challenge.challengeId,
      'runtime-wallet-password',
      challenge.indexes.map((index) => first.mnemonic[index]),
      disconnected
    )
    assert.equal(created.backupVerified, true)
    first.mnemonic.fill('')
    walletAddress = WalletContractV5R1.create({ publicKey: Buffer.from(created.publicKey, 'hex') }).address.toString()
    const operationId = 'runtime-signed-operation'
    const operation = await wallet.sendTransfer(
      { operationId, messages: [{ address: walletAddress, amount: '1' }] },
      async () => true
    )
    assert.equal(operation.phase, 'submitted')
    await wallet.shutdown()
    const reopenedWallet = new WalletManager(undefined, walletBridge)
    await reopenedWallet.init()
    assert.equal(reopenedWallet.getState().isLocked, true)
    await reopenedWallet.unlock('runtime-wallet-password')
    assert.equal(reopenedWallet.getOperation(operationId)?.boc, operation.boc)
    assert.equal(broadcasts, 1)
    const original = reopenedWallet.snapshot().accounts.activeId
    assert.ok(original)
    const historyEntry = {
      id: 'runtime-original-history',
      type: 'receive' as const,
      address: walletAddress,
      amount: '42',
      timestamp: Date.now(),
      status: 'confirmed' as const,
    }
    await reopenedWallet.getPaymentHistory().add(historyEntry)
    await reopenedWallet.renameAccount(original, 'Original')
    const originalIdentity = reopenedWallet.getIdentitySnapshot()
    assert.ok(originalIdentity)
    const disconnect = async () => {}
    await assert.rejects(reopenedWallet.beginWalletCreation('runtime-wrong-password', true), /password/i)
    const secondDraft = await reopenedWallet.beginWalletCreation('runtime-wallet-password', true)
    const badChallenge = await reopenedWallet.challengeWalletCreation(secondDraft.creationId, 'runtime-wallet-password')
    await assert.rejects(
      reopenedWallet.completeWalletCreation(
        secondDraft.creationId,
        badChallenge.challengeId,
        'runtime-wallet-password',
        ['invalid-one', 'invalid-two', 'invalid-three'],
        disconnect
      ),
      /words do not match/
    )
    assert.equal(reopenedWallet.snapshot().accounts.activeId, original)
    assert.equal(reopenedWallet.snapshot().accounts.profiles.length, 1)
    const goodChallenge = await reopenedWallet.challengeWalletCreation(
      secondDraft.creationId,
      'runtime-wallet-password'
    )
    const second = {
      ...(await reopenedWallet.completeWalletCreation(
        secondDraft.creationId,
        goodChallenge.challengeId,
        'runtime-wallet-password',
        goodChallenge.indexes.map((index) => secondDraft.mnemonic[index]),
        disconnect
      )),
      mnemonic: secondDraft.mnemonic,
    }
    const secondId = reopenedWallet.snapshot().accounts.activeId
    assert.ok(secondId && secondId !== original)
    assert.notEqual(second.addressRaw, created.addressRaw)
    assert.equal(reopenedWallet.snapshot().transactions.length, 0)
    assert.equal(reopenedWallet.getOperation(operationId), undefined)
    assert.equal(second.backupVerified, true)
    const recoveredPhrase = await reopenedWallet.exportMnemonic('runtime-wallet-password')
    assert.ok(recoveredPhrase.mnemonic.every((word, index) => word === second.mnemonic[index]))
    recoveredPhrase.mnemonic.fill('')
    await assert.rejects(reopenedWallet.exportMnemonic('runtime-wrong-password'), /password/i)

    await reopenedWallet.selectAccount(original, disconnect)
    assert.equal(reopenedWallet.getState().isLocked, false)
    assert.equal(reopenedWallet.getState().addressRaw, created.addressRaw)
    assert.equal(reopenedWallet.getState().backupVerified, true)
    assert.equal(reopenedWallet.getOperation(operationId)?.boc, operation.boc)
    assert.ok(reopenedWallet.snapshot().transactions.some(({ id }) => id === historyEntry.id))
    assert.notEqual(reopenedWallet.getIdentitySnapshot()?.revision, originalIdentity.revision)
    await assert.rejects(reopenedWallet.getBalance(originalIdentity), /identity changed/)

    const imported = await reopenedWallet.importAdditionalWallet(
      [...second.mnemonic],
      'runtime-wallet-password',
      'v4R2',
      disconnect
    )
    const importedId = reopenedWallet.snapshot().accounts.activeId
    assert.ok(importedId && importedId !== secondId && importedId !== original)
    assert.equal(imported.walletVersion, 'v4R2')
    assert.equal(reopenedWallet.snapshot().transactions.length, 0)
    await assert.rejects(
      reopenedWallet.importAdditionalWallet([...second.mnemonic], 'runtime-wallet-password', 'v5R1', disconnect),
      /already in your wallet list/
    )
    assert.equal(reopenedWallet.snapshot().accounts.activeId, importedId)
    const secondTarget = await reopenedWallet.walletTarget(secondId)
    const inactiveWords = await reopenedWallet.exportProfileMnemonic(
      secondId,
      secondTarget.fingerprint,
      'runtime-wallet-password'
    )
    assert.ok(inactiveWords.mnemonic.every((word, index) => word === second.mnemonic[index]))
    inactiveWords.mnemonic.fill('')
    assert.equal(reopenedWallet.snapshot().accounts.activeId, importedId)
    await reopenedWallet.selectAccount(secondId, disconnect)
    second.mnemonic.fill('')
    assert.equal(reopenedWallet.snapshot().accounts.activeId, secondId)
    assert.equal(reopenedWallet.snapshot().accounts.profiles.length, 3)
    assert.equal(reopenedWallet.getState().isLocked, false)
    let releaseSwitch = () => {}
    let switching = false
    const switchingWallet = reopenedWallet.selectAccount(original, async () => {
      switching = true
      await new Promise<void>((resolve) => {
        releaseSwitch = resolve
      })
    })
    await until(() => switching, 'wallet switch before manual lock')
    reopenedWallet.lock()
    releaseSwitch()
    await switchingWallet
    assert.equal(reopenedWallet.getState().isLocked, true)
    await reopenedWallet.selectAccount(secondId, disconnect)
    assert.equal(reopenedWallet.getState().isLocked, true)
    const storedProfiles = reopenedWallet.snapshot().accounts.profiles
    await reopenedWallet.shutdown()

    // An account from the previous multi-wallet format used its own password.
    const { WalletKeyStorage } = await import('../../../../wallet-engine')
    const { ElectronSafeStorageAdapter } = await import('../../../adapters/electron-secure-storage')
    const { writeSecureFileAtomic } = await import('../../../utils/secure-fs')
    const files = await import('node:fs/promises')
    const previousId = randomUUID()
    const previousPath = join(profile, 'wallets', previousId, 'wallet-key.dat')
    const previousVault = new WalletKeyStorage(new ElectronSafeStorageAdapter(), {
      filePath: previousPath,
      files,
      writeAtomic: writeSecureFileAtomic,
      delete: async () => {},
      fingerprint: async () => null,
      quarantine: async () => {
        throw new Error('Fixture does not quarantine this vault')
      },
    })
    const previousWallet = await previousVault.generateFromMnemonic('runtime-previous-wallet-password')
    const previousAddress = WalletContractV5R1.create({ publicKey: previousWallet.keypair.publicKey }).address
    previousWallet.mnemonic.fill('')
    previousVault.destroy()
    await writeFile(
      join(profile, 'wallet-profiles.json'),
      JSON.stringify({
        schemaVersion: 1,
        activeId: secondId,
        profiles: [
          ...storedProfiles,
          {
            id: previousId,
            name: null,
            address: previousAddress.toString(),
            addressRaw: previousAddress.toRawString(),
          },
        ],
      }),
      { mode: 0o600 }
    )

    const multiWallet = new WalletManager(undefined, walletBridge)
    await multiWallet.init()
    assert.equal(multiWallet.snapshot().accounts.activeId, secondId)
    assert.equal(multiWallet.getState().addressRaw, second.addressRaw)
    assert.equal(multiWallet.getState().isLocked, true)
    await multiWallet.unlock('runtime-wallet-password')
    const resumedPhrase = await multiWallet.exportMnemonic('runtime-wallet-password')
    const resumedChallenge = await multiWallet.createBackupChallenge('runtime-wallet-password')
    await multiWallet.verifyBackup(
      resumedChallenge.challengeId,
      'runtime-wallet-password',
      resumedChallenge.indexes.map((index) => resumedPhrase.mnemonic[index])
    )
    resumedPhrase.mnemonic.fill('')
    assert.equal(multiWallet.getState().backupVerified, true)
    multiWallet.setAutoLockMinutes(0.01)
    await until(() => Boolean(multiWallet.getState().isLocked), 'automatic Wallet lock')
    multiWallet.setAutoLockMinutes(5)
    await multiWallet.selectAccount(original, disconnect)
    assert.equal(multiWallet.getState().isLocked, true)
    await multiWallet.selectAccount(secondId, disconnect)
    assert.equal(multiWallet.getState().isLocked, true)
    await multiWallet.changePassword('runtime-wallet-password', 'runtime-new-wallet-password')
    assert.equal(multiWallet.getState().isLocked, true)
    await assert.rejects(multiWallet.unlock('runtime-wallet-password'), /password/i)
    await multiWallet.unlock('runtime-new-wallet-password')
    await multiWallet.selectAccount(previousId, disconnect)
    assert.equal(multiWallet.getState().isLocked, true)
    assert.equal(multiWallet.snapshot().accounts.needsPreviousPassword, true)
    await assert.rejects(multiWallet.unlock('runtime-new-wallet-password'), /previous password/i)
    await multiWallet.unlockShared('runtime-new-wallet-password', 'runtime-previous-wallet-password')
    assert.equal(multiWallet.getState().addressRaw, previousAddress.toRawString())
    assert.equal(multiWallet.snapshot().accounts.needsPreviousPassword, false)
    multiWallet.lock()
    await multiWallet.unlock('runtime-new-wallet-password')
    await multiWallet.selectAccount(original, disconnect)
    assert.equal(multiWallet.getState().isLocked, false)
    const deleteTarget = await multiWallet.walletTarget(secondId)
    await multiWallet.removeTarget(secondId, deleteTarget.fingerprint, 'runtime-new-wallet-password')
    assert.equal(multiWallet.snapshot().accounts.activeId, original)
    assert.equal(multiWallet.snapshot().accounts.profiles[0].name, 'Original')
    await multiWallet.unlock('runtime-new-wallet-password')
    assert.equal(multiWallet.getOperation(operationId)?.boc, operation.boc)
    assert.ok((await multiWallet.getPaymentHistory().getAll()).some(({ id }) => id === historyEntry.id))
    await multiWallet.selectAccount(importedId, disconnect)
    assert.equal(multiWallet.getState().addressRaw, imported.addressRaw)
    await multiWallet.unlock('runtime-new-wallet-password')
    let approve = (_value: boolean) => {}
    let shown = false
    const staleTransfer = multiWallet
      .sendTransfer(
        { operationId: 'runtime-stale-approval', messages: [{ address: walletAddress, amount: '1' }] },
        () => {
          shown = true
          return new Promise<boolean>((resolve) => {
            approve = resolve
          })
        }
      )
      .then(
        () => assert.fail('Approval from the previous wallet was accepted'),
        (error: unknown) => assert.match(String(error), /Wallet session changed/)
      )
    await until(() => shown, 'transfer approval before switching wallets')
    await multiWallet.selectAccount(original, disconnect)
    await multiWallet.selectAccount(importedId, disconnect)
    approve(true)
    await staleTransfer
    const forgotten = await multiWallet.getForgetSnapshot()
    assert.ok(forgotten)
    await multiWallet.forgetWallet(forgotten.fingerprint)
    const recoveryDirectory = join(profile, 'wallets', importedId, 'wallet-recovery')
    const [recoveryId] = await files.readdir(recoveryDirectory)
    assert.deepEqual(
      await files.readFile(join(recoveryDirectory, recoveryId, 'wallet-workspace.dat')),
      await files.readFile(join(profile, 'wallet-workspace.dat'))
    )
    await multiWallet.unlock('runtime-new-wallet-password')
    assert.equal(multiWallet.getOperation(operationId)?.boc, operation.boc)
    const archived = (await multiWallet.listArchives()).find(({ archiveId }) => archiveId === recoveryId)
    assert.ok(archived)
    await multiWallet.restoreArchive(archived, 'runtime-new-wallet-password', 'runtime-new-wallet-password', disconnect)
    assert.equal(multiWallet.getState().addressRaw, imported.addressRaw)
    assert.ok(!(await multiWallet.listArchives()).some(({ archiveId }) => archiveId === recoveryId))
    const restoredId = multiWallet.snapshot().accounts.activeId
    assert.ok(restoredId)
    const phrase = await multiWallet.exportMnemonic('runtime-new-wallet-password')
    await multiWallet.recoverProfile(restoredId, phrase.mnemonic, 'runtime-reset-wallet-password', 'v4R2', disconnect)
    assert.equal(multiWallet.getState().addressRaw, imported.addressRaw)
    await multiWallet.selectAccount(original, disconnect)
    await assert.rejects(multiWallet.unlock('runtime-reset-wallet-password'), /previous Wallet password/i)
    await multiWallet.unlockShared('runtime-reset-wallet-password', 'runtime-new-wallet-password')
    assert.equal(multiWallet.getOperation(operationId)?.boc, operation.boc)
    await multiWallet.selectAccount(previousId, disconnect)
    const oldVault = await multiWallet.getForgetSnapshot()
    assert.ok(oldVault)
    await multiWallet.forgetWallet(oldVault.fingerprint)
    const obsolete = (await multiWallet.listArchives()).find(({ walletId }) => walletId === previousId)
    assert.ok(obsolete)
    const target = await multiWallet.archiveTarget(obsolete)
    assert.ok(target)
    await assert.rejects(multiWallet.deleteArchive(obsolete, 'stale-fingerprint'), /changed before deletion/)
    await multiWallet.deleteArchive(obsolete, target.fingerprint)
    assert.equal(await multiWallet.archiveTarget(obsolete), null)
    assert.equal(multiWallet.snapshot().accounts.activeId, original)
    assert.ok(multiWallet.snapshot().accounts.profiles.some(({ id }) => id === restoredId))
    assert.equal(broadcasts, 1)
    await multiWallet.shutdown()
    report(
      'PASS: one Wallet password protects created, imported and migrated wallets across switching, restart and password change'
    )

    const { getDefaultSettings } = await import('../../../settings')
    const { SettingsCoordinator } = await import('../../../settings/coordinator')
    const { UI_DIMENSIONS } = await import('../../../../shared/constants')
    const { TabManager } = await import('../../tabs')
    const { setMainWindow } = await import('../../main')
    const events: Array<{ channel: string; args: unknown[] }> = []
    let image: Buffer | undefined
    let releaseRedirect: (() => void) | undefined
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://alpha.ton')
      if (url.pathname === '/slow') return
      if (url.pathname === '/late-redirect') {
        releaseRedirect = () => {
          response.writeHead(302, { Location: 'http://beta.ton/late' })
          response.end()
        }
        return
      }
      if (url.pathname === '/broken') {
        response.destroy()
        return
      }
      if (url.pathname === '/redirect') {
        response.writeHead(302, { Location: '/two' })
        response.end()
        return
      }
      if (url.pathname === '/probe.js') {
        response.writeHead(200, { 'Content-Type': 'text/javascript' })
        response.end(firstScript)
        return
      }
      if (url.pathname === '/image.png' && image) {
        response.writeHead(200, { 'Content-Type': 'image/png' })
        response.end(image)
        return
      }
      response.writeHead(200, { 'Content-Type': 'text/html', 'Content-Security-Policy': "script-src 'self'" })
      response.end(html(url.pathname))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    assert(address && typeof address !== 'string')
    const window = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    })
    setMainWindow(window)
    await window.loadURL('data:text/html,<body>Runtime fixture</body>')

    const { OverlayManager } = await import('../../overlay-manager')
    const { PageFindController } = await import('../../page-find')
    const { LIGHT_BASE_COLORS } = await import('../../../../shared/theme-tokens')
    const overlayDirectory = join(process.cwd(), 'resources', 'overlay')
    protocol.handle('app', (request) => {
      const url = new URL(request.url)
      const files = ['/overlay.html', '/overlay.js']
      if (url.hostname !== 'overlay' || !files.includes(url.pathname)) return new Response(null, { status: 404 })
      return net.fetch(pathToFileURL(join(overlayDirectory, url.pathname)).toString())
    })
    const appearance: ReturnType<typeof getDefaultSettings>['appearance'] = {
      ...getDefaultSettings().appearance,
      theme: 'custom:runtime-light',
      customThemes: [
        {
          id: 'runtime-light',
          name: 'Runtime Light',
          isDark: false,
          colors: LIGHT_BASE_COLORS,
          createdAt: 0,
          updatedAt: 0,
        },
      ],
    }
    const overlays = new OverlayManager(() => appearance)
    const overlayContents: WebContents[] = []
    const collect = (_event: Electron.Event, contents: WebContents) => overlayContents.push(contents)
    app.on('web-contents-created', collect)
    overlays.attachWindow(window, () => {})
    app.off('web-contents-created', collect)
    const bounds = { x: 20, y: 20, width: 220, height: 150 }
    const menu = { type: 'menu', items: [{ id: 'copy', label: 'Copy' }] }
    const show = (id: string, content: Parameters<typeof overlays.show>[2] = menu) => {
      assert(overlays.show(id, bounds, content, undefined, { autoDismiss: false }))
      const views = window.contentView.children as WebContentsView[]
      return views.at(-1)!.webContents
    }
    const check = async (overlay: WebContents, background: string, color: string, filter: string, label: string) =>
      until(
        () =>
          overlay.executeJavaScript(`(() => {
            const root = document.getElementById('root')
            const style = getComputedStyle(root)
            return root.textContent === 'Copy' && style.backgroundColor === ${JSON.stringify(background)}
              && style.color === ${JSON.stringify(color)} && style.backdropFilter === ${JSON.stringify(filter)}
          })()`),
        label
      )
    try {
      assert(overlayContents.length > 0)
      await Promise.all(
        overlayContents.map(
          (contents) =>
            new Promise<void>((resolve) => {
              if (contents.getURL() && !contents.isLoading()) resolve()
              else contents.once('did-finish-load', () => resolve())
            })
        )
      )
      for (const id of ['input-context-menu', 'page-context-menu']) {
        appearance.theme = 'custom:runtime-light'
        const overlay = show(id)
        await check(overlay, 'rgb(236, 240, 243)', 'rgb(28, 35, 44)', 'none', `${id}: light`)
        appearance.theme = 'resistance-dog'
        assert.equal(show(id), overlay)
        await check(overlay, 'rgb(35, 46, 57)', 'rgb(245, 245, 245)', 'none', `${id}: Resistance Dog`)
        overlays.hide(id)
        assert.equal(show('tab-menu'), overlay)
        await check(
          overlay,
          'rgba(255, 255, 255, 0.07)',
          'rgb(245, 245, 245)',
          'blur(12px) saturate(1.4)',
          'pooled glass menu'
        )
        overlays.hide('tab-menu')
      }
      const suggestions = {
        type: 'suggestions',
        selectedIndex: 0,
        items: [
          { id: 'docs', title: 'Tonnet docs', url: 'https://docs.example.invalid', visitCount: 3 },
          { id: 'help', title: 'Tonnet help', url: 'https://help.example.invalid', visitCount: 1 },
        ],
      }
      const suggestionStyle = async (overlay: WebContents, background: string, foreground: string) =>
        until(
          () =>
            overlay.executeJavaScript(`(() => {
              const root = document.getElementById('root')
              const style = getComputedStyle(root)
              const title = root.querySelector('.suggestion-title')
              const url = root.querySelector('.suggestion-url')
              const count = root.querySelector('.suggestion-visits')
              return style.backgroundColor === ${JSON.stringify(background)}
                && style.backdropFilter === 'none'
                && getComputedStyle(title).color === ${JSON.stringify(foreground)}
                && getComputedStyle(url).color !== getComputedStyle(count).color
                && getComputedStyle(root.querySelector('.selected')).backgroundColor !== 'rgba(0, 0, 0, 0)'
                && title.textContent === 'Tonnet docs'
                && url.textContent === 'https://docs.example.invalid'
                && count.textContent === '3x'
            })()`),
          'themed address suggestions'
        )
      appearance.theme = 'custom:runtime-light'
      const dropdown = show('suggestions', suggestions)
      await suggestionStyle(dropdown, 'rgb(236, 240, 243)', 'rgb(28, 35, 44)')
      assert.equal(
        await dropdown.executeJavaScript(`(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }))
        return document.querySelector('.selected .suggestion-title').textContent
      })()`),
        'Tonnet help'
      )
      overlays.hide('suggestions')
      appearance.theme = 'resistance-dog'
      assert.equal(show('suggestions', suggestions), dropdown)
      await suggestionStyle(dropdown, 'rgb(35, 46, 57)', 'rgb(245, 245, 245)')
      overlays.hide('suggestions')
      assert.equal(show('tab-menu'), dropdown)
      await check(
        dropdown,
        'rgba(255, 255, 255, 0.07)',
        'rgb(245, 245, 245)',
        'blur(12px) saturate(1.4)',
        'standard overlay reused after suggestions'
      )
      overlays.hide('tab-menu')
      report(
        'PASS: address suggestions follow both themes, preserve contents and keyboard selection, and do not recolor pooled views'
      )

      const wallet = show('wallet-menu', {
        ...menu,
        surface: { background: 'rgb(35, 46, 60)', foreground: 'rgb(245, 245, 245)' },
      })
      await check(wallet, 'rgb(35, 46, 60)', 'rgb(245, 245, 245)', 'none', 'Wallet keeps its explicit surface')
      overlays.hide('wallet-menu')
    } catch (error) {
      overlays.destroy()
      protocol.unhandle('app')
      throw error
    }
    report('PASS: address and page context menus follow the theme; pooled Glass and Wallet menus stay unchanged')

    const send = window.webContents.send.bind(window.webContents)
    if (visible) {
      window.show()
      window.focus()
    } else
      window.on('show', () => {
        throw new Error('Runtime verification must never display a window')
      })
    window.webContents.send = (channel: string, ...args: unknown[]) => {
      events.push({ channel, args })
      send(channel, ...args)
    }
    const manager = new TabManager()
    const pageFind = new PageFindController(window, manager, overlays)
    const bagPath = join(profile, 'storage', 'a'.repeat(64))
    await mkdir(bagPath, { recursive: true })
    await writeFile(
      join(bagPath, 'file.html'),
      '<!doctype html><title>Storage fixture</title><style id="storage-explorer-theme"></style><body>Local file</body>'
    )
    manager.attachWindow(
      window,
      address.port,
      {
        overlayManager: overlays,
        proxyManager: new EventEmitter(),
        storageManager: {
          getBagDetails: async () => ({
            path: bagPath,
            dir_name: '',
            files: [
              { name: 'file.html', size: 125 },
              { name: 'notes/readme.txt', size: 55 },
            ],
          }),
        },
        historyManager: { addEntry() {} },
        paymentInterceptor: { consumeXhrPaymentToken: () => null, registerOnSession() {} },
      } as never,
      undefined,
      () => pageFind.reposition()
    )
    try {
      await manager.createTab('test', 'http://alpha.ton/one')
      const view = manager.getActiveView()!
      const wc = view.webContents
      const privacyLogs: string[] = []
      wc.on('console-message', (details) => {
        if (details.message.startsWith('[Privacy]')) privacyLogs.push(details.message)
      })
      const loaded = async (path: string) =>
        until(
          () =>
            wc.getURL() === `http://alpha.ton${path}` && !wc.isLoading() && window.contentView.children.includes(view),
          path
        )
      await manager.navigateInTab('test', 'http://alpha.ton/one')
      await loaded('/one')

      const settings = new SettingsCoordinator({
        tabManager: manager,
        proxyManager: { isActive: () => false },
        storageManager: { isActive: () => false },
      } as ConstructorParameters<typeof SettingsCoordinator>[0])
      const emptyBar = view.getBounds()
      await settings.apply({ appearance: { showBookmarksBar: true } })
      assert.deepEqual(view.getBounds(), emptyBar, 'A saved preference alone must not reserve a blank row')
      manager.updateBookmarksBarVisibility(true)
      assert.deepEqual(view.getBounds(), {
        ...emptyBar,
        y: emptyBar.y + UI_DIMENSIONS.BOOKMARKS_HEIGHT,
        height: emptyBar.height - UI_DIMENSIONS.BOOKMARKS_HEIGHT,
      })
      manager.updateBookmarksBarVisibility(false)
      assert.deepEqual(view.getBounds(), emptyBar, 'Removing the last entry reclaims the row immediately')
      report('PASS: rendered bookmarks bar alone reserves space in the native page')

      // Chromium search results depend on a visible widget. Supply a deterministic result to
      // exercise real overlay geometry and renderer state without revealing the fixture window.
      const nativeFind = wc.findInPage
      let findRequest = 0
      wc.findInPage = (query, options) => {
        assert.equal(query, 'FindFixture')
        assert.equal(options?.forward, true)
        const requestId = ++findRequest
        const activeMatchOrdinal = options?.findNext ? 2 : 1
        queueMicrotask(() => wc.emit('found-in-page', {}, { requestId, activeMatchOrdinal, matches: 2 }))
        return requestId
      }
      assert(pageFind.show())
      const findView = window.contentView.children.at(-1)! as WebContentsView
      const findContents = findView.webContents
      await until(() => findContents.executeJavaScript("!!document.querySelector('.find-input')"), 'Find input')
      await findContents.executeJavaScript("document.querySelector('.find-input').value = 'FindFixture'")
      assert(overlays.handleAction(findContents, 'query', { query: 'FindFixture' }))
      await until(
        () => findContents.executeJavaScript("document.querySelector('.find-count').textContent === '1/2'"),
        'settled Find matches'
      )
      await findContents.executeJavaScript("document.querySelector('[data-action=next]').focus()")
      const readFind = () =>
        findContents.executeJavaScript(`JSON.stringify([
        document.querySelector('.find-input').value,
        document.querySelector('.find-count').textContent,
        document.activeElement?.getAttribute('data-action')
      ])`)
      const findState = await readFind()
      assert.equal(findState, JSON.stringify(['FindFixture', '1/2', 'next']))
      show('unrelated-menu')
      const unrelatedView = window.contentView.children.at(-1)! as WebContentsView
      const unrelatedBounds = unrelatedView.getBounds()
      for (const width of [350, 320, 410, 0]) {
        manager.updateWalletSidebarWidth(width)
        const page = view.getBounds()
        const expectedWidth = Math.max(1, Math.min(360, page.width - 24))
        assert.deepEqual(findView.getBounds(), {
          x: page.x + page.width - expectedWidth - 12,
          y: page.y + 12,
          width: expectedWidth,
          height: 48,
        })
        assert.deepEqual(unrelatedView.getBounds(), unrelatedBounds)
        assert.equal(await readFind(), findState)
        assert.equal(findRequest, 1, 'Moving the panel must not run another search')
      }
      overlays.hide('unrelated-menu')
      assert(overlays.handleAction(findContents, 'next', {}))
      await until(
        () => findContents.executeJavaScript("document.querySelector('.find-count').textContent === '2/2'"),
        'Find next match after moving the panel'
      )
      pageFind.close()
      wc.findInPage = nativeFind
      report('PASS: Find reanchors across right-panel changes without losing the query, results, or focused control')

      const withStatusBar = view.getBounds()
      await settings.apply({ appearance: { showStatusBar: false } })
      assert.deepEqual(view.getBounds(), {
        ...withStatusBar,
        height: withStatusBar.height + UI_DIMENSIONS.STATUSBAR_HEIGHT,
      })
      await settings.apply({ appearance: { showStatusBar: true } })
      assert.deepEqual(view.getBounds(), withStatusBar)
      report('PASS: applying status bar visibility immediately updates the active page bounds')

      const [initialWidth, initialHeight] = window.getContentSize()
      window.setContentSize(800, initialHeight)
      await settings.apply({ appearance: { tabOrientation: 'vertical', sidebarWidth: 240, showStatusBar: false } })
      assert.equal(view.getBounds().x, UI_DIMENSIONS.COMPACT_SIDEBAR_WIDTH)
      window.setContentSize(1200, initialHeight)
      await until(() => view.getBounds().x === 240, 'vertical sidebar width restored')
      const contentWidth = window.getContentBounds().width
      const originalVerticalBounds = view.getBounds()
      // The right slot uses the default widths of the Wallet and Cocoon panels.
      for (const rightPanelWidth of [0, 350, 320]) {
        manager.updateWalletSidebarWidth(rightPanelWidth)
        manager.updateSidebarWidth(280)
        const duringDrag = view.getBounds()
        assert.deepEqual(duringDrag, {
          ...originalVerticalBounds,
          x: 280,
          width: contentWidth - 280 - rightPanelWidth,
        })
        await settings.apply({ appearance: { sidebarWidth: 280 } })
        assert.deepEqual(view.getBounds(), duringDrag)
        await settings.apply({ appearance: { sidebarWidth: 240 } })
      }
      manager.updateWalletSidebarWidth(0)
      window.setContentSize(initialWidth, initialHeight)
      await settings.apply({ appearance: { tabOrientation: 'horizontal', showStatusBar: true } })
      assert.deepEqual(view.getBounds(), withStatusBar)
      report('PASS: dragging vertical tabs respects the right panel before saving and keeps the status bar hidden')

      assert.deepEqual(await wc.executeJavaScript('window.firstScript'), {
        timezone: 0,
        cores: 4,
        platform: 'Win32',
        node: 'undefined',
        privileged: 'undefined',
        intlStatic: 'function',
      })
      assert(privacyLogs.some((line) => line.includes('Page protections installed:')))
      assert(!privacyLogs.some((line) => /failed|incomplete/.test(line)))
      report('PASS: protections visible to the first page script under strict CSP; Node/privileged IPC isolated')

      await wc.executeJavaScript(
        `const ctx = document.getElementById('canvas').getContext('2d'); ctx.fillStyle = 'rgb(100,110,120)'; ctx.fillRect(0,0,2,2);`
      )
      const rawPixels = () =>
        wc.executeJavaScriptInIsolatedWorld(999, [
          { code: "Array.from(document.getElementById('canvas').getContext('2d').getImageData(0,0,2,2).data)" },
        ])
      const original = await rawPixels()
      const exported = await wc.executeJavaScript(`(async () => {
      const canvas = document.getElementById('canvas');
      const before = Array.from(canvas.getContext('2d').getImageData(0,0,2,2).data);
      const url = canvas.toDataURL();
      const blob = await new Promise(resolve => canvas.toBlob(resolve));
      const after = Array.from(canvas.getContext('2d').getImageData(0,0,2,2).data);
      const zero = document.createElement('canvas'); zero.width = 0;
      let invalidCallback = false; try { canvas.toBlob(null); } catch (error) { invalidCallback = error.name === 'TypeError'; }
      const options = { year: 'numeric' }; new Intl.DateTimeFormat('en', options);
      return { before, after, url, size: blob.size, zero: zero.toDataURL(), invalidCallback, options };
    })()`)
      assert.deepEqual(await rawPixels(), original)
      assert.deepEqual(exported.before, exported.after)
      assert.notDeepEqual(exported.before, original)
      assert(exported.size > 0 && exported.url.startsWith('data:image/png'))
      assert.equal(exported.zero, 'data:,')
      assert.equal(exported.invalidCallback, true)
      assert.deepEqual(exported.options, { year: 'numeric' })
      const compatibility = await wc.executeJavaScript(`(() => {
        const unused = document.createElement('canvas'); unused.toDataURL();
        const transferred = !!unused.transferControlToOffscreen();
        const offscreen = new OffscreenCanvas(2,2); const ctx = offscreen.getContext('2d');
        const method = ctx.getImageData;
        for (let i=0;i<1000;i++) offscreen.getContext('2d');
        const pc = new RTCPeerConnection({ iceServers: [] });
        let calls = 0; const listener = () => calls++;
        pc.addEventListener('icecandidate', listener); pc.addEventListener('icecandidate', listener);
        pc.dispatchEvent(new Event('icecandidate')); pc.removeEventListener('icecandidate', listener);
        pc.dispatchEvent(new Event('icecandidate'));
        const object = { handleEvent() { calls++; } }; pc.addEventListener('icecandidate', object);
        pc.dispatchEvent(new Event('icecandidate')); pc.removeEventListener('icecandidate', object);
        pc.dispatchEvent(new Event('icecandidate'));
        pc.onicecandidate = listener; const propertyIdentity = pc.onicecandidate === listener;
        pc.onicecandidate = null; pc.close();
        return { transferred, wrapperStable: ctx.getImageData === method, calls, propertyIdentity };
      })()`)
      assert.deepEqual(compatibility, { transferred: true, wrapperStable: true, calls: 2, propertyIdentity: true })
      const exportPixels = await deadline(
        'decode exported PNG',
        wc.executeJavaScriptInIsolatedWorld(999, [
          {
            code: `(async () => {
        const image = new Image();
        await new Promise((resolve, reject) => {
          image.onload = resolve; image.onerror = () => reject(new Error('Exported PNG failed to load'));
          image.src = ${JSON.stringify(exported.url)};
        });
        const copy = document.createElement('canvas'); copy.width = 2; copy.height = 2;
        const ctx = copy.getContext('2d'); ctx.drawImage(image, 0, 0);
        return Array.from(ctx.getImageData(0,0,2,2).data);
      })()`,
          },
        ])
      )
      assert.deepEqual(exportPixels, exported.before)
      image = Buffer.from(exported.url.split(',')[1], 'base64')
      const tainted = await deadline(
        'cross-origin tainted canvas',
        wc.executeJavaScript(`(async () => {
        const image = new Image();
        await new Promise((resolve, reject) => {
          image.onload = resolve; image.onerror = () => reject(new Error('Foreign PNG failed to load'));
          image.src = 'http://foreign.ton/image.png';
        });
        const canvas = document.createElement('canvas'); canvas.getContext('2d').drawImage(image,0,0);
        const errors = [];
        try { canvas.toDataURL(); } catch (error) { errors.push(error.name); }
        try { canvas.toBlob(() => {}); } catch (error) { errors.push(error.name); }
        return errors;
      })()`)
      )
      assert.deepEqual(tainted, ['SecurityError', 'SecurityError'])
      const webgl = await wc.executeJavaScript(`(() => {
        const gl = document.createElement('canvas').getContext('webgl');
        return { available: !!gl, vendor: gl ? gl.getParameter(37445) : null,
          rtcStatic: typeof RTCPeerConnection.generateCertificate };
      })()`)
      if (webgl.available) assert.equal(webgl.vendor, 'Intel Inc.')
      assert.equal(webgl.rtcStatic, 'function')
      report('PASS: canvas exports leave source pixels intact; read noise stable; native edge cases preserved')

      await wc.executeJavaScript("location.href = '/two'", true)
      await loaded('/two')
      const nativeIndex = wc.navigationHistory.getActiveIndex()
      assert(nativeIndex > 0)
      assert(wc.navigationHistory.canGoBack())
      const lastNavigation = () =>
        events.filter((event) => event.channel === 'page:navigate').at(-1)?.args[0] as {
          nativeIndex: number
          newVisit: boolean
        }
      assert.equal(lastNavigation().nativeIndex, nativeIndex)
      assert.equal(lastNavigation().newVisit, true)
      wc.navigationHistory.goBack()
      await loaded('/one')
      wc.navigationHistory.goForward()
      await loaded('/two')
      assert.equal(lastNavigation().newVisit, false)
      await manager.navigateInTab('test', 'http://alpha.ton/redirect')
      await loaded('/two')
      report('PASS: native link and redirect event order reattaches the page')

      const eventCount = events.filter((event) => event.channel === 'page:navigate').length
      await wc.executeJavaScript("history.replaceState({}, '', '#'+ 'x'.repeat(20000))")
      await new Promise((resolve) => setTimeout(resolve, 100))
      assert.equal(events.filter((event) => event.channel === 'page:navigate').length, eventCount)
      await manager.navigateInTab('test', 'http://alpha.ton/one')
      await loaded('/one')
      report('PASS: long same-document URL cannot escape the page-event boundary')

      await wc.executeJavaScript(
        "const frame = document.createElement('iframe'); frame.src = 'http://frame.ton/broken'; document.body.append(frame)"
      )
      await new Promise((resolve) => setTimeout(resolve, 300))
      assert.equal(wc.getURL(), 'http://alpha.ton/one')
      await manager.navigateInTab('test', 'http://alpha.ton/slow')
      await until(() => wc.isLoading() && window.contentView.children.includes(view), 'slow navigation stays visible')
      assert.equal(manager.stopActivePage(), true)
      await until(() => !wc.isLoading(), 'stop loading')
      assert(window.contentView.children.includes(view))
      manager.hideAllViews('test')
      assert.equal(manager.stopActivePage(), false)
      assert(!window.contentView.children.includes(view))
      assert(await manager.createTab('other', 'ton://start'))
      assert(manager.switchTab('test'))
      assert.equal(manager.getActiveView(), null)
      assert(!window.contentView.children.includes(view))
      assert(manager.closeTab('other'))
      const retained = wc.getURL()
      const historyLength = wc.navigationHistory.getAllEntries().length
      await manager.navigateInTab('test', retained)
      assert(window.contentView.children.includes(view))
      assert.equal(wc.navigationHistory.getAllEntries().length, historyLength)
      report('PASS: subframe failure stays isolated; Stop and internal-page return preserve visible content/history')

      await manager.navigateInTab('test', 'http://alpha.ton/late-redirect')
      await until(() => !!releaseRedirect, 'waiting for cross-domain redirect')
      manager.hideAllViews('test')
      const resets = events.filter((event) => event.channel === 'tab:history-reset').length
      releaseRedirect!()
      await until(() => !wc.isLoading(), 'cancelled hidden redirect')
      assert.equal(manager.getActiveView(), null)
      assert(!window.contentView.children.includes(view))
      assert.equal(events.filter((event) => event.channel === 'tab:history-reset').length, resets)
      report('PASS: a late redirect cannot replace an internal page')

      const firstSession = wc.session
      await wc.executeJavaScript('localStorage.setItem("test", "saved"); document.cookie = "test=saved"')
      assert.equal(await wc.executeJavaScript('localStorage.getItem("test")'), 'saved')
      assert.equal((await firstSession.cookies.get({ name: 'test' })).length, 1)
      await manager.navigateInTab('test', 'http://beta.ton/one')
      await until(
        () =>
          manager.getActiveView()?.webContents.getURL() === 'http://beta.ton/one' &&
          !manager.getActiveView()?.webContents.isLoading(),
        'domain replacement'
      )
      const second = manager.getActiveView()!.webContents
      assert.notEqual(second.session, firstSession)
      assert(wc.isDestroyed())
      const metric = app.getAppMetrics().find((process) => process.pid === second.getOSProcessId())
      if (process.platform !== 'linux') assert.equal(metric?.sandboxed, true)
      await second.executeJavaScriptInIsolatedWorld(999, [{ code: 'window.__isolationProbe = true; undefined' }])
      assert.equal(await second.executeJavaScript('typeof window.__isolationProbe'), 'undefined')
      await settings.apply({ appearance: { theme: 'custom:runtime-light', customThemes: appearance.customThemes } })
      await manager.loadStorageBag('test', 'a'.repeat(64))
      const listing = manager.getActiveView()!.webContents
      assert.equal(
        await listing.executeJavaScript('getComputedStyle(document.body).backgroundColor'),
        'rgb(242, 245, 248)',
        'the generated listing starts in the selected theme'
      )
      await listing.executeJavaScript("document.querySelector('.folder-link').click()")
      assert.equal(await listing.executeJavaScript("document.querySelector('.current').textContent"), 'notes')
      const listingUrl = listing.getURL()
      await settings.apply({ appearance: { theme: 'resistance-dog' } })
      await until(
        () => listing.executeJavaScript("getComputedStyle(document.body).backgroundColor === 'rgb(16, 23, 30)'"),
        'open listing returns to the stock theme without refreshing'
      )
      assert.equal(listing.getURL(), listingUrl)
      assert.equal(await listing.executeJavaScript("document.querySelector('.current').textContent"), 'notes')

      await manager.loadBagFile('test', 'a'.repeat(64), 'file.html')
      const bagFile = manager.getActiveView()!.webContents
      await settings.apply({ appearance: { theme: 'custom:runtime-light' } })
      assert.equal(
        await bagFile.executeJavaScript("document.getElementById('storage-explorer-theme').textContent"),
        '',
        'content owned by a bag never receives the browser theme'
      )
      await manager.loadStorageBag('test', 'a'.repeat(64))
      assert.equal(
        await manager.getActiveView()!.webContents.executeJavaScript('getComputedStyle(document.body).backgroundColor'),
        'rgb(242, 245, 248)',
        'the cached listing uses the current theme when reopened'
      )
      report('PASS: Storage listing follows the saved theme without losing its folder; bag files stay isolated')
      await manager.loadBagFile('test', 'a'.repeat(64), 'file.html')
      assert(manager.getActiveView()!.webContents.getURL().startsWith('file:'))
      assert.equal(await manager.getActiveView()!.webContents.executeJavaScript('typeof require'), 'undefined')
      assert(manager.sessions.getTabDomain('test') === `bag:${'a'.repeat(64)}`)
      report('PASS: domain and Storage-file session isolation preserved')

      // The inactive partition no longer has a tab or an entry in the live session list.
      const { clearBrowsingData } = await import('../../browsing-data')
      await clearBrowsingData([])
      await manager.navigateInTab('test', 'http://alpha.ton/one')
      await until(
        () =>
          manager.getActiveView()?.webContents.getURL() === 'http://alpha.ton/one' &&
          !manager.getActiveView()?.webContents.isLoading(),
        'reopen cleared site'
      )
      const reopened = manager.getActiveView()!.webContents
      assert.equal(reopened.session, firstSession)
      assert.equal(await reopened.executeJavaScript('localStorage.getItem("test")'), null)
      assert.equal((await firstSession.cookies.get({ name: 'test' })).length, 0)
      report('PASS: clearing inactive partitions removes cookies and local storage')
    } finally {
      pageFind.dispose()
      manager.dispose()
      overlays.destroy()
      protocol.unhandle('app')
      window.destroy()
      server.closeAllConnections()
      server.close()
    }
    app.exit(0)
  })
  .catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`)
    app.exit(1)
  })
