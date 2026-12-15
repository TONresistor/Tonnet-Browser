import { WalletHistoryManager as CoreHistory, WalletTransactionSchema } from '../../wallet-engine'
import { SafeStorageWrapper } from '../history/safe-storage-wrapper'
import { z } from 'zod'
import { createLogger } from '../../shared/logger'
import type { ISecureStorage } from '../ports/secure-storage'
export class WalletHistoryManager extends CoreHistory {
  constructor(name = 'wallet-history', storage?: ISecureStorage, directory?: string) {
    super(
      new SafeStorageWrapper(
        name,
        { version: 1, migrate: (raw) => raw, parse: (raw) => z.array(WalletTransactionSchema).parse(raw) },
        storage,
        directory
      ),
      createLogger('wallet:history')
    )
  }
}
