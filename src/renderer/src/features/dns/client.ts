import type { DnsBid } from '@shared/ipc-contract/wallet'

export const dnsClient = {
  lookup: (domain: string) => window.electron.dns.lookup(domain),
  bid: (bid: DnsBid) => window.electron.dns.bid(bid),
  resolve: (domain: string) => window.electron.dns.resolve(domain),
}
