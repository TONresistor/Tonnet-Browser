import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import {
  decryptWalletSecret,
  encryptWalletSecret,
  PasswordEnvelopeSchema,
  WalletDecryptionError,
} from '../../wallet-engine'
import { SafeStorageWrapper } from '../history/safe-storage-wrapper'
import type { ISecureStorage } from '../ports/secure-storage'

const PasswordGroup = z.object({
  envelope: PasswordEnvelopeSchema,
  linked: z.array(z.string()),
})
const WorkspaceSchema = PasswordGroup.extend({ previous: z.array(PasswordGroup).default([]) })
type Workspace = z.infer<typeof WorkspaceSchema>
const STORE_NAME = 'wallet-workspace'

export class WalletWorkspacePassword {
  private value: Workspace | null = null
  private readonly repository: SafeStorageWrapper<Workspace>
  private readonly filePath: string

  constructor(root: string, storage: ISecureStorage) {
    this.filePath = join(root, `${STORE_NAME}.dat`)
    this.repository = new SafeStorageWrapper(
      STORE_NAME,
      { version: 1, migrate: (raw) => raw, parse: (raw) => WorkspaceSchema.parse(raw) },
      storage,
      root
    )
  }

  async load(): Promise<void> {
    this.value = await this.repository.read()
  }

  exists(): boolean {
    return this.value !== null
  }

  recoveryFile(): string | undefined {
    return this.exists() ? this.filePath : undefined
  }

  isLinked(id: string): boolean {
    return this.value?.linked.includes(id) ?? false
  }

  async credential(password: string, previousWalletId?: string): Promise<string> {
    try {
      const group = previousWalletId
        ? this.value?.previous.find(({ linked }) => linked.includes(previousWalletId))
        : this.value
      if (!group) throw new Error('Wallet password is missing')
      const secret = await decryptWalletSecret(group.envelope, password)
      if (secret.type !== 'seed') throw new Error('Invalid wallet password storage')
      return secret.seed
    } catch {
      throw new WalletDecryptionError('Invalid Wallet password')
    }
  }

  async create(password: string): Promise<string> {
    const credential = randomBytes(32).toString('hex')
    const envelope = await encryptWalletSecret({ type: 'seed', seed: credential }, password, randomBytes(32))
    await this.save({ envelope, linked: [], previous: [] })
    return credential
  }

  usesPreviousWorkspace(id: string): boolean {
    return this.value?.previous.some(({ linked }) => linked.includes(id)) ?? false
  }

  async reset(password: string): Promise<string> {
    const credential = randomBytes(32).toString('hex')
    const envelope = await encryptWalletSecret({ type: 'seed', seed: credential }, password, randomBytes(32))
    const current = this.value
    const previous = current?.previous ?? []
    await this.save({
      envelope,
      linked: [],
      previous: current?.linked.length
        ? [...previous, { envelope: current.envelope, linked: current.linked }]
        : previous,
    })
    return credential
  }

  async link(id: string): Promise<void> {
    if (!this.value || this.isLinked(id)) return
    const previous = this.value.previous
      .map((group) => ({ ...group, linked: group.linked.filter((linked) => linked !== id) }))
      .filter((group) => group.linked.length)
    await this.save({ ...this.value, linked: [...this.value.linked, id], previous })
  }

  async change(currentPassword: string, nextPassword: string): Promise<void> {
    const credential = await this.credential(currentPassword)
    const current = this.value!
    const envelope = await encryptWalletSecret(
      { type: 'seed', seed: credential },
      nextPassword,
      Buffer.from(current.envelope.publicKey, 'hex')
    )
    await this.save({ ...current, envelope })
  }

  async clear(): Promise<void> {
    if (!this.value) return
    await this.repository.delete()
    this.value = null
  }

  private async save(value: Workspace): Promise<void> {
    await this.repository.write(value)
    this.value = value
  }
}
