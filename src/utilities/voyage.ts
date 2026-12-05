const VOYAGE_URL = 'https://api.voyageai.com/v1/embeddings'

type VoyageResponse = { data: { embedding: number[]; index: number }[] }

/**
 * Embeds a search query with Voyage. Must use the same model and dimension as the
 * stored breed profiles, which were embedded with input_type "document".
 */
export const embedQuery = async (text: string): Promise<number[]> => {
  const apiKey = process.env.VOYAGE_API_KEY
  if (!apiKey) throw new Error('VOYAGE_API_KEY is not set')
  const model = process.env.VOYAGE_MODEL || 'voyage-3.5'
  const dimension = Number(process.env.EMBEDDING_DIM || 1024)

  const response = await fetch(VOYAGE_URL, {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      input: [text],
      model,
      input_type: 'query',
      output_dimension: dimension,
    }),
  })
  if (!response.ok) {
    const detail = await response.text()
    throw new Error(`Voyage embeddings failed with ${response.status}: ${detail.slice(0, 300)}`)
  }

  const body = (await response.json()) as VoyageResponse
  const vector = body.data[0]?.embedding
  if (!vector || vector.length !== dimension) {
    throw new Error(`Voyage returned ${vector?.length ?? 0} dimensions; expected ${dimension}`)
  }
  return vector
}

/** pgvector text literal, e.g. "[0.1,0.2]". */
export const toVectorLiteral = (vector: number[]): string => `[${vector.join(',')}]`
