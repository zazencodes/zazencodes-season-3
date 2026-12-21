import { modelId, type GatewayModel } from '../shared.ts'

function zero(value: unknown) {
  return value === 0 || (typeof value === 'string' && /^0+(?:\.0+)?$/.test(value))
}

export function catalog(data: unknown): GatewayModel[] {
  if (!Array.isArray(data)) throw new Error('Invalid model catalog')
  const models = new Map<string, GatewayModel>()
  for (const entry of data) {
    if (entry?.type !== 'language' || !Array.isArray(entry.tags) || !entry.tags.includes('tool-use')) continue
    const { id, name, pricing } = entry
    if (typeof id !== 'string' || !modelId.test(id)) continue
    // Never infer zero cost from missing prices, promotional names or a zero base tier.
    const free = zero(pricing?.input) && zero(pricing?.output) && Object.values(pricing).every(zero)
    models.set(id, { id, name: typeof name === 'string' && name.trim() ? name : id, free })
  }
  if (!models.size) throw new Error('No compatible models')
  return [...models.values()].sort((a, b) => a.id.localeCompare(b.id))
}

export async function gatewayModels() {
  const response = await fetch('https://ai-gateway.vercel.sh/v1/models', {
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) throw new Error('Gateway catalog unavailable')
  return catalog((await response.json()).data)
}
